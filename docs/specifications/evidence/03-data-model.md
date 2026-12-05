<!--
FILE: docs/specifications/evidence/03-data-model.md
PURPOSE: Forensic evidence pack for the CapeWise persistence + data-model domain (Firestore, Postgres/Drizzle, caches, object storage, search index).
LAST-VERIFIED: 2026-11-29 (C5 `watchlists`/`match_logs` rows and the watchlist-tombstone row re-verified against the working tree; all other rows retain their 2026-10-06/2026-11-14 evidence and were not re-run)
CHANGE NOTES: - Initial capture for the data-model specification.
  - 2026-11-14: corrected the audit write path (server Admin-SDK route, no direct client write), the platform collection (`/platform/auditLogs/entries`), and the stale `ipAddress` / `user_profiles`-role facts; other facts retain their 2026-10-06 evidence.
  - 2026-11-29: removed the `capewise_watchlist_{…}` localStorage-key row. The zero-consumer hook that wrote it (`src/hooks/usePropertyWatchlist.ts`) was deleted; watchlist state is Firestore-backed via the `watchlists` collection (`src/hooks/useWatchlists.ts:101`). The row is retained as an explicit "no such key" entry so the key is not re-invented.
-->

# Evidence Pack 03 — Data Model & Persistence

## Scope

Read-only forensic capture of every persistence surface actually referenced in the working tree:

- **(A) Cloud Firestore** — collection/document paths reached from client SDK (`src/**`), from the Express server via Admin SDK (`server.ts`), from Cloud Functions (`functions/src/**`), and from seeders (`scripts/seed.ts`, `src/server/functions/seedDatabase.ts`). Rules coverage read from `firestore.rules`.
- **(B) PostgreSQL / Drizzle** — `src/db/schema.ts`, `src/db/index.ts`, `src/db/drizzle.config.ts`, `src/db/operations.ts`, plus the two tracked `.sql` artifacts.
- **(C) Caches & object storage** — 5 IndexedDB databases, Cache Storage (service worker), localStorage/sessionStorage keys, Azure Blob + SAS minting, Firebase Storage, Algolia index shape.

Evidence precedence applied: executable code > `.sql` artifacts > tests > config (`firebase.json`, `firestore.rules`) > TS types > UI > docs.

**Method notes (commands actually run):**
- `grep -rn "collection(" --include="*.ts" --include="*.tsx" src/ server.ts scripts/`
- `grep -rhoE "doc\(\s*db,\s*'[^']+'(,\s*'[^']+')*" --include="*.ts" --include="*.tsx" src/ | sort -u`
- `grep -oE "match /[A-Za-z_][A-Za-z_0-9]*/?\{?" firestore.rules | … | sort -u` (37 distinct match segments)
- `find . -name "firestore.indexes.json" -not -path "./node_modules/*"` → **no matches**
- `ls -la drizzle` → **NO drizzle/ dir**
- `git ls-files | grep -iE "\.sql$"` → exactly 2 files: `docs/data/pg-tenant-id-migration.sql`, `src/db/postgres-planning-schema.sql`
- `wc -l` on the file set enumerated in this pack (58 data-model-relevant files, 10,686 lines total)

Not read (per handling rules): `.env`, `seeded_credentials.json`, `credentials_export.md`, service-account keys. Field **names** only, from the generating code.

---

## Inventories

### A1. Firestore path registry — every path referenced in code

Key: **Access** = `C` client SDK / `A` Admin SDK (`server.ts`, functions) / `S` seeder script. **Rule** = guarded by an explicit `match` block in `firestore.rules` (Y/N). Absence of a rule ⇒ default-deny for client SDK.

| # | Path | Access | Rule | Tenant/owner field(s) | Timestamps | Soft delete | Writer (file:line) |
|---|---|---|---|---|---|---|---|
| 1 | `users/{uid}` | C,A,S | Y | `tenantId`, `role`/`roles`, `isSuperAdmin` | `createdAt`,`updatedAt`,`lastLoginAt` | ✗ | `src/db/operations.ts:74`, `server.ts:3133`, `server.ts:7028`, `src/lib/tenancy.ts:220`, `scripts/seed.ts:269` |
| 2 | `user_profiles/{uid}` | C,A,S | Y | `tenantId`, `role`, `tenantName` | `createdAt`,`updatedAt` | `deletedAt`/`deletedBy`/`restoredAt` **read-only** | `server.ts:3134`, `server.ts:7042`, `src/contexts/useProfile.ts:164`, `scripts/seed.ts:270` |
| 3 | `userPreferences/{uid}` | C | Y | ✗ (uid-keyed) | `createdAt`,`updatedAt` | ✗ | `src/contexts/useLayerPreferences.ts:153,294` |
| 4 | `layer_preferences/{uid}` (legacy) | C,A | Y | `ownerUid`,`tenantId` | `updatedAt` | ✗ | `server.ts:7058`, `src/contexts/useLayerPreferences.ts:190` (migrates → 3) |
| 5 | `tenants/{tenantId}` | C,A,S | Y | (is the tenant) | `createdAt`,`updatedAt` | ✗ | `server.ts:3245`, `server.ts:7019`, `src/pages/app/TenantsPage.tsx:109`, `src/lib/tenancy.ts:159` |
| 6 | `tenants/{t}/roles/{roleId}` | C | Y | (parent) | ✗ | `deleteTenantRole` hard-deletes | `src/lib/tenancy.ts:119,125,136` |
| 7 | `tenants/{t}/config/{configId}` | C | Y | (parent) | `updatedAt` | ✗ | `src/lib/tenancy.ts:167` (only inside dead `createTenant`) |
| 8 | `tenants/{t}/system_internal/{docId}` | A | Y (`write:false`) | (parent) | — | ✗ | rule only, no code writer |
| 9 | `tenants/{t}/system_internal/quotaUsage` | C | Y (explicit override) | (parent) | `lastUpdatedAt` | ✗ | `src/hooks/useQuotaMonitor.ts:123` |
| 10 | `tenants/{t}/auditLogs/{logId}` | A | Y | (parent) | `timestamp` | ✗ | `server.ts:2885` → `src/services/audit/AuditLogService.ts:206-212` (Admin SDK; client create denied) |
| 11 | `tenants/{t}/system_internal/auditLogs/{logId}` | — | Y | (parent) | — | ✗ | **rule only, zero code refs** |
| 12 | `tenants/{t}/users/{userId}` | A | **N** | `role` | `createdAt` | ✗ | `server.ts:2896` |
| 13 | `tenants/{t}/users/{uid}/mapPresets/{presetId}` | C | Y | (parent+uid) | `createdAt` | ✗ | `src/components/map/MapPresetSelector.tsx:183` |
| 14 | `tenants/{t}/properties/{propertyId}` | S,A | **N** | (parent) | — | ✗ | `scripts/seed.ts:413`; read `src/backend/vectorTiles.ts:73` (unwired) |
| 15 | `saved_projects/{projectId}` | C | Y | `ownerUid`,`tenantId` | `createdAt`,`updatedAt` | `status:'active'│'archived'` | `src/hooks/useProjects.ts:149` |
| 16 | `drawings/{drawingId}` | C | Y | `ownerUid`,`tenantId` | `createdAt`,`updatedAt` | ✗ | `src/hooks/useDrawings.ts:159` |
| 17 | `annotations/{annotationId}` | C | Y | `ownerUid`,`tenantId` | `createdAt`,`updatedAt` | ✗ | `src/hooks/useAnnotations.ts:177` |
| 18 | `saved_views/{viewId}` (= "saved maps") | C | Y | `ownerUid`,`tenantId` | `createdAt`,`updatedAt` | ✗ | `src/hooks/useSavedMaps.ts:162` |
| 19 | `bookmarks/{bookmarkId}` | C | Y | `ownerUid`,`tenantId` | `createdAt`,`updatedAt` | ✗ | `src/hooks/useBookmarks.ts:157` |
| 20 | `deals/{dealId}` | C | Y | `ownerUid`,`tenantId` | `createdAt`,`updatedAt` (ISO string) | ✗ | `src/hooks/useDeals.ts:168` |
| 21 | `tasks/{taskId}` | C | Y | `ownerUid` **only** | `createdAt`,`updatedAt` | ✗ | `src/hooks/useTasks.ts:138` |
| 22 | `watchlists/{watchlistId}` | C | Y | `ownerUid` only | `createdAt`,`updatedAt` (ISO) | ✗ | `src/hooks/useWatchlists.ts:138` |
| 23 | `match_logs/{logId}` | C,A | Y | `ownerUid` only | `matchedAt` | ✗ (`delete:false`) | read `useWatchlists.ts:97`, `useNotifications.ts:57`; written `functions/src/watchlistAlerts.ts:166` |
| 24 | `erfs/{erfId}` | C,A,S | Y | `tenantId` (absent in seed) | `updatedAt` (optional) | ✗ | `scripts/seed.ts:412`; read `useErfSearch.ts:322`, `MapPage.tsx:2570`, `server.ts:1260` |
| 25 | `source_catalog/{sourceId}` | C | Y | ✗ | — | ✗ | **read-only** `src/hooks/useSourceCatalog.ts:297`; no writer anywhere |
| 26 | `verified_locations/{locationId}` | C | Y | ✗ (`verifiedBy`) | `verifiedAt` | ✗ | `src/hooks/useOSINTVerification.ts:60` |
| 27 | `imported_geojson/{layerId}` | C,A | Y | `tenantId`,`ownerId` | `createdAt` | `status:'active'` | `src/hooks/useTenantData.ts:140`; read `server.ts:1053,4694` |
| 28 | `imported_geojson/{layerId}/features/{featureId}` | C | Y | `tenantId`,`layerId` | `createdAt` | ✗ | `src/hooks/useTenantData.ts:160,166` |
| 29 | `importedGeoJsonLayers/{l}/features/{f}` (camelCase) | C | **N** | — | `updatedAt` | ✗ | `src/hooks/useOSINTVerification.ts:72` — **path-name fork, rule-denied** |
| 30 | `project_evidence/{evidenceId}` | C | Y | `ownerUid` (hook) **vs** `tenantId` (engine) | `createdAt`,`updatedAt` | ✗ | `src/hooks/useProjectEvidence.ts:120`; `src/services/EvidenceEngine.ts:97` |
| 31 | `spatial_findings/{findingId}` | C | **N** | `tenantId` | `updatedAt` | ✗ | `src/services/EvidenceEngine.ts:243,261,270` — **rule-denied** |
| 32 | `property_attachments/{attachmentId}` | C | Y | `ownerUid`,`ownerEmail` | `createdAt` | ✗ | `src/hooks/usePropertyAttachments.ts:116` |
| 33 | `property_notes/{noteId}` | C,A | Y | `userUid`,`userEmail` (no tenantId) | `createdAt`,`updatedAt` | `isArchived` (never set true) | `src/db/operations.ts:188,259`; `server.ts:5713` |
| 34 | `field_observations/{obsId}` | C,A | Y | `userUid`,`userEmail` | `createdAt` | ✗ | `src/db/operations.ts:356`; rule `firestore.rules:441` |
| 35 | `property_leads/{leadId}` | C,A | Y | `userUid`,`userEmail` | `createdAt` | ✗ | `src/db/operations.ts:490`; rule `firestore.rules:449` |
| 36 | `ai_configurations/{docId}` | C | Y | ✗ | `lastSyncedAt` | ✗ | `src/lib/firebaseAi.ts:331` (single doc `default`) |
| 37 | `jobs/{jobId}` | C | Y | `tenantId`,`ownerUid`(optional) | `createdAt`,`startedAt`,`completedAt` | ✗ | `src/jobs/job-system.ts:244` — **module has zero consumers** |
| 38 | `gis_reports/{reportId}` | A(read C) | Y | `userId` (**not** `ownerUid`) | `createdAt` | ✗ | `server.ts:4759`, `functions/src/gisAgent.ts:129`; polled `src/components/ai/GisAgentPanel.tsx:172` |
| 39 | `participatory_submissions/{submissionId}` | — | Y | `tenantId` | — | ✗ | **rule only; zero code refs** |
| 40 | `audit_logs/{logId}` | C | Y (super_admin) | ✗ | `timestamp` | ✗ | read `src/components/admin/RBACDiagnosticView.tsx:97`; **no writer** |
| 41 | `__platform__/superadmin/auditLogs/{logId}` (legacy) | C (read) | Y (super_admin) | ✗ | `timestamp` | ✗ | **no writer — read-only historical** (`firestore.rules:205-208`, client create denied); platform entries now land in `/platform/auditLogs/entries`, which `SuperAdminAuditDashboard.tsx:71` reads |
| 42 | `diagnostics/{docId}` | C | Y (read super) | ✗ (`userId`) | `timestamp` | ✗ | `src/lib/robustFetch.ts:52`; read `RBACDiagnosticView.tsx:71`, `SuperAdminDashboard.tsx:78` |
| 43 | `impersonation_logs/{logId}` | A(read C) | **N** | ✗ (no tenantId) | `timestamp` | ✗ | `server.ts:7969`; client read `ImpersonationLogsPage.tsx:61` → **denied → fake fallback** |
| 44 | `system/{docId}` | C | Y (public read, write false) | ✗ | — | ✗ | health pings `ConnectionHealthContext.tsx:123`, `firebaseAi.ts:490` |
| 45 | `_diagnostics_health_check_/ping` | C | **N** | ✗ | — | ✗ | `src/components/map/SpatialDiagnosticsOverlay.tsx:173` |
| 46 | `adminInvites/{uid}` | A | **N** | `tenantId`,`role` | `createdAt` | `status:'pending'` | `server.ts:3397` |
| 47 | `tenantUsers/{uid}` | A | **N** | `tenantId`,`role` | `createdAt` | ✗ | `server.ts:3407` |
| 48 | `tenant_invites/{CODE}` | A | **N** | `tenantId`,`role` | `lastUsedAt` | `active:bool` | `server.ts:7104` (+auto-seed at 7111-7134) |
| 49 | `areaSummaries/{tenantId}_{hash}` | A | **N** | `tenantId` | `createdAt` | ✗ | `server.ts:1518,1539,1847` |
| 50 | `tenantQuotas/{tenantId}_{YYYY-MM-DD}` | A | **N** | `tenantId` | `updatedAt` | ✗ | `server.ts:1752,1826` |
| 51 | `placeCache/{key}` | A | **N** | partial (`tenantId` in 2 of 3 shapes) | `createdAt`,`expiresAt` | ✗ | `server.ts:2034/2076, 2261/2389, 2512/2545` |
| 52 | `propertyEnrichment/{propertyId│lat_lng}` | A | **N** | ✗ | `timestamp` (number) | ✗ | `server.ts:3464`, read `server.ts:4471` |
| 53 | `_api_cache/{key}` | A | **N** | ✗ | `timestamp` (number) | ✗ | `server.ts:4061,4093,4195,4230,4371,4399` |
| 54 | `property_data/{docId}` | A (read) | **N** | `tenantId` | — | ✗ | `server.ts:4509` — **read-only; never written** |
| 55 | `suburbs/{slug}` | S | **N** | ✗ | — | ✗ | `scripts/seed.ts:328` — **never read** |
| 56 | `feature_flags/dev` | S | **N** | ✗ | `updatedAt` | ✗ | `scripts/seed.ts:424` — **never read** |
| 57 | `system_events/{autoId}` | A | **N** | `tenantId` | `timestamp` | ✗ | `server.ts:1098` |
| 58 | `dead_letter_queue/{autoId}` | A | **N** | `tenantId` | `createdAt` | `status:'pending'` | `src/backend/indexingTrigger.ts:185` (unwired) |
| 59 | `_jobs/{autoId}` | A | **N** | `tenantId` | `createdAt` | `status:'pending'` | `src/backend/indexingTrigger.ts:214` (unwired) |
| 60 | `_app_check` (limit-1 probe) | A | **N** | ✗ | — | ✗ | `server.ts:599` |
| 61 | `agentState/{userId}` | A | **N** | ✗ | `lastUpdated` (number) | ✗ | `src/functions/gisAgent.ts:68` — **file not in deployed `functions/` source, zero importers** |

**Distinct rule-guarded top-level names (31):** `ai_configurations, annotations, audit_logs, bookmarks, deals, diagnostics, drawings, erfs, field_observations, gis_reports, imported_geojson, jobs, layer_preferences, match_logs, participatory_submissions, __platform__, project_evidence, property_attachments, property_leads, property_notes, saved_projects, saved_views, source_catalog, system, tasks, tenants, userPreferences, user_profiles, users, verified_locations, watchlists` (+ subcollections `roles, config, system_internal, auditLogs, users, mapPresets, features, superadmin`).

### A2. Document shapes (derived from writes in code)

**`users/{uid}`** — two mutually incompatible writers produce different shapes:
- Mirror/upsert path (`src/db/operations.ts:75-80`): `uid: string`, `email: string`, `lastLoginAt: ISO string`, `updatedAt: ISO string`.
- Provisioning path (`server.ts:7028-7040`, `server.ts:7164-7176`): `uid`, `email`, `displayName`, `photoURL: string│null`, **`roles: string[]`** (array), `tenantId`, `status:'active'`, `lastLoginAt: Date`, `updatedAt: Date`.
- Signup path (`server.ts:3122-3136`): `uid`, `id`, `email`, `fullName`, `displayName`, `role: string` (scalar), `tenantId`, `isSuperAdmin: bool`, `updatedAt: serverTimestamp`, `defaultMapCenter:{lat,lng}`, `defaultZoom:12`, `defaultBasemap:'hybrid'`, `theme:'dark-intelligence'`, plus `aliasFor: string` on alias docs (`server.ts:3137`).
- Seeder (`scripts/seed.ts:264-270`): same as signup path.
- **Consequence:** `resolveRequesterIdentity` (`server.ts:450-462`) reads only the scalar `role`; docs written by the onboarding path have `roles[]` and no `role` ⇒ claim-less tokens fall through to `user_profiles`.

**`user_profiles/{uid}`** — `UserProfile` (`src/contexts/useProfile.ts:58-76`): `uid: string`, `fullName: string│null`, `role?: 'user'│'analyst'│'admin'│'owner'│'viewer'│string`, `tenantId?: string`, `tenantName?: string`, `defaultMapCenter:{lat:number,lng:number}`, `defaultZoom:number`, `defaultBasemap:string`, `preferredLayers?: string[]` (declared legacy), `theme: string`, `notificationPreferences?: {emailAlerts: bool, productUpdates: bool}`, `createdAt?`, `updatedAt?`. Server adds `email` (`server.ts:3337`), `isSuperAdmin` (`server.ts:5862` region), `deletedAt/deletedBy/restoredAt/restoredBy` (read-only, see gaps).

**`userPreferences/{uid}`** — `LayerPreferences` (`src/contexts/useLayerPreferences.ts:64-78`): `uid: string`, `defaultViews: string[]`, `opacities?: Record<string,number>`, `mapTheme?: string`, `baseMap?: string`, `viewState?: {latitude, longitude, zoom, pitch?, bearing?}`, `createdAt?`, `updatedAt?: Timestamp`. Canonical type mirror: `ViewState`/`MapViewState` in `src/types/domain.ts:577-596`. Writes: 5 debounced effects in `src/pages/app/MapPage.tsx:2149` (defaultViews), `:2247` (opacities), `:2262` (mapTheme), `:2277` (baseMap), `:2299-2306` (viewState), all `setTimeout(...,2000)` + `clearTimeout`; epsilon guard `±0.0001` lat/lng, `±0.1` zoom (`MapPage.tsx:2290-2296`); `isLighthouseAudit` early-return at `:2145/:2243/:2258/:2273/:2285`.

**`layer_preferences/{uid}`** (legacy, divergent shape) — `server.ts:7058-7066` and `server.ts:7194-7202`: `ownerUid`, `tenantId`, `lastBasemap:'hybrid'`, `opacityOverrides:{}`, `layerOrder:['osm','parcels','zoning']`, `updatedAt`. Migration on read into `userPreferences` at `useLayerPreferences.ts:189-202`.

**`tenants/{t}`** — three divergent shapes: `Tenant` (`src/lib/tenancy.ts:48-55`: `id,name,ownerId,createdAt,maxUsers:50,currentUsers:1,status:'active'│'suspended'`); provisioning batch (`server.ts:7020-7026`: `id,name,createdAt:Date,updatedAt:Date` — **no ownerId/maxUsers/currentUsers**); admin invite (`server.ts:3245`); UI create (`src/pages/app/TenantsPage.tsx:109-114`: `name, adminEmail: string, tier: string, createdAt` — **none of the tenancy.ts fields**). `addMemberToTenant` (`src/lib/tenancy.ts:196-201`) gates on `currentUsers >= maxUsers`, which the provisioning path never writes.

**`deals/{id}`** — `DealRecord` (`src/types/domain.ts:447-485`): `id`, `parcelId`, `erfNumber?`, `projectName?`, `address?`, `coordinates?: [lng,lat]`, `stage: DealStage` (10-value snake_case union, `domain.ts:332-342`), `priority?: 'High'│'Medium'│'Low'`, `value: number`, `estimatedValue?`, `offerAmount?`, `notes?`, `tags?: string[]`, `assignedTo?: string[]`, **`ownerUid: string` (required)**, `tenantId?`, `createdAt`/`updatedAt` (ISO string in practice), `expectedCloseDate?`, `closedAt?`, `evidenceDossier?: DealEvidenceDossier` (`domain.ts:426-440`), `stageHistory?: {stage,enteredAt,exitedAt?,duration?}[]`, `lastActivity?`, `activityCount?`, `attachments?: {id,name,url,type,uploadedAt}[]`, `[key:string]: unknown`. Deprecated PascalCase twin: `Deal` in `src/types/capewise.ts:441-497`.

**`drawings/{id}`** — `useDrawings.ts:53-75`: `id`, `ownerUid`, `projectId: string│null`, `parcelId: string│null`, `title`, `imageUrl?: string│null`, `geometryType: 'Point'│'LineString'│'Polygon'│'MultiPolygon'`, **`geometry: string` (JSON.stringify'd GeoJSON, `:148`, `:171`)**, `style: {strokeColor,strokeWidth,fillColor,fillOpacity}`, `privacy:'private'│'shared'│'public'`, `sourceRefs: string[]`, `order?: number`, `tenantId`, `createdAt`/`updatedAt: Timestamp`. Reader `JSON.parse`s string geometry (`:100-104`). Sort is client-side (`:112-119`).

**`annotations/{id}`** — `useAnnotations.ts:56-77`: `id`, `ownerUid`, `tenantId?`, `projectId: string│null`, `parcelId: string│null`, `targetType: 'drawing'│'map'│'saved-map'│'placeholder-feature'│'parcel'`, `targetId`, `title`, `body`, `imageUrl?`, `geometry?: any│null` (object, not stringified — asymmetry vs drawings), `style?: {stroke,strokeWidth,fill,fillOpacity}│null`, `sourceRefs: string[]`, `createdAt`, `updatedAt`.

**`saved_views/{id}`** — `useSavedMaps.ts:60-72`: viewport `{latitude,longitude,zoom,pitch,bearing}`, `id`, `ownerUid`, `tenantId?`, `projectId: string│null`, `title`, `description`, `viewport`, `visibleLayers: string[]`, `activeFilters: any`, `createdAt`, `updatedAt`.

**`bookmarks/{id}`** — `useBookmarks.ts:53-68`: `id`, `ownerUid`, `tenantId?`, `label`, `type:'map-state'│'feature'│'area'│'placeholder'`, `mapStateRef?`, `mapState?: any`, `projectId: string│null`, `featureRef?: any`, `sourceRefs: string[]`, `notes?`, `createdAt`, `updatedAt`.

**`tasks/{id}`** — `useTasks.ts:51-63`: `id`, `ownerUid`, `title`, `description?`, `status:'todo'│'in_progress'│'done'`, `priority:'low'│'medium'│'high'`, `dueDate?: string`, `parentId?: string`, `order: number`, `createdAt`, `updatedAt`. **No `tenantId`** — cross-tenant leakage surface within a user's own docs is nil, but there is no tenant pin in rules for `tasks`.

**`watchlists/{id}`** — `useWatchlists.ts:57-64`: `id`, `ownerUid`, `name`, `filters: {minPrice?,maxPrice?,zoning?,allotmentArea?}`, `createdAt`/`updatedAt` ISO strings.

**`match_logs/{id}`** — `useWatchlists.ts:66-74` + writer `functions/src/watchlistAlerts.ts:152-159`: `watchlistId`, `ownerUid`, `erfNumber`, `allotmentArea`, `matchedAt: ISO string`, `read: boolean`. `id` only materialised client-side from `doc.id`.

**`project_evidence/{id}`** — two writers, two shapes:
- Hook (`src/hooks/useProjectEvidence.ts:48-62`): `id, projectId, ownerUid, type:'image'│'document'│'video', url, thumbnailUrl?, caption, location?:{lat,lng}, createdAt, updatedAt`. **No tenantId.**
- Engine (`src/services/EvidenceEngine.ts:88-97` writing `VerifiedEvidenceItem`, `src/types/evidence.ts:67-83`): `id, projectId, propertyId, type: EvidenceType, title, description, coordinates?: [lng,lat], provenance:{sourceName,sourceUri?,sourceCrs,capturedAt,collectorUid,collectorName?,method,versionOrFiscalYear?}, rawPayload?, verified: bool, verifiedAt?, verifierUid?` **plus `tenantId` + `updatedAt`**. **No `ownerUid`** ⇒ rule `create: isRequestOwnerMatch()` (`firestore.rules:391`) denies it.

**`spatial_findings/{id}`** — `SpatialFinding` (`src/types/evidence.ts:110-130`): `id, projectId, propertyId, briefId?, category: FindingCategory, title, summary, deterministicCalculation?:{method,inputParameters,outputMetrics,valuationMatrix?}, linkedEvidenceIds: string[], confidenceScore: 0..1, severityOrImpact:'positive'│'neutral'│'advisory'│'high_risk', recommendation?, createdAt` **+ `tenantId`, `updatedAt`** (`EvidenceEngine.ts:234-240`).

**`property_attachments/{id}`** — `usePropertyAttachments.ts:47-57`: `id, propertyId, ownerUid, ownerEmail, fileName, fileId, mimeType, url, createdAt`.

**`imported_geojson/{layerId}`** — `useTenantData.ts:140-155`: `name, tenantId, ownerId, createdAt, featureCount, validationSummary, status:'active', provenance:{tenantId, sourceFilename, importTimestamp, validationStatus:'success', rejectedFeatures:[]}`.
**`…/features/{featureId}`** — `useTenantData.ts:160,166-170`: spreads the whole raw GeoJSON `Feature` (`type`, `geometry`, `properties`) **plus** `tenantId`, `layerId`, `createdAt`. Comment says "first 100 features"; code slices **500** (`:164`).

**`erfs/{erfId}`** — seed shape (`scripts/seed.ts:341-411`): `id, erfNumber, allotmentArea, zoning, lastValuation, landValue, bedrooms, propertyType, status`, optionally `improvementValue, address, extentSqm, center{lat,lng}`. **No `tenantId`**, yet `server.ts:1260` queries `erfs.where('tenantId','==',tenantId)` and the tile builder (`server.ts:4552`) reads `data.coordinates` which the seed never writes. Superset type: `ParcelRecord` (`src/types/domain.ts:225-298`).

**`property_notes` / `field_observations` / `property_leads`** (Firestore mirror) — see B3; written by `src/db/operations.ts:191-203 / 358-368 / 492-503`. Fields: `id (=doc.id), propertyId, title, content, color:'white', isArchived:false, isPinned:bool, createdAt:ISO, updatedAt:ISO, userUid, userEmail` / `observationText, riskRating, lat:'', lng:''` / `clientName, clientContact, interestLevel, notes:'', budgetZar:0`. **No `tenantId`** despite `firestore.rules:433-454` granting tenant-member reads via `isDocTenantMember()` (which then never matches) — access survives only via `isDocOwner()`.

**Audit doc** — written only by the server: `POST /api/admin/audit-log` (`server.ts:2885`) calls `AuditLogService.logEvent(..., {strict: true})`, which writes via Admin SDK to `tenants/{t}/auditLogs/{logId}` or `platform/auditLogs/entries/{logId}` (`src/services/audit/AuditLogService.ts:200-221`). Client `AuditService` posts `action, targetId, targetTenant, justification, metadata, ipAddress` (`src/services/AuditService.ts:72-79`); the server ignores the client `ipAddress` and stamps actor uid/email/role, `req.ip` and user agent from the verified token/request, and derives tenant scope from the verified claims. Entry shape: `id, tenantId, scope, action, actor{uid,email,role,ipHash,userAgent}, resourceType, resourceId, outcome, metadata, timestamp` (`AuditLogEntry`, `src/services/audit/AuditLogService.ts:67-85`). The legacy `__platform__/superadmin/auditLogs` collection is read-only historical.

**`ai_configurations/default`** (`src/lib/firebaseAi.ts:333-341`): `provider, mode, defaultModel, onDeviceFallbackEnabled: bool, sdkPath:'firebase/ai', lastSyncedAt: ISO`.

**`tenants/{t}/system_internal/quotaUsage`** (`src/hooks/useQuotaMonitor.ts:123-127`): `{ [YYYY-MM-DD]: number }` dynamic per-day top-level fields + `limit: number` + `lastUpdatedAt: ISO`.

**`placeCache/{key}`** — 3 incompatible shapes in 1 collection:
1. `nearby_{lat}_{lng}_{radius}_{categories}` → `results: any[], expiresAt: number(ms), createdAt: Timestamp` — **not tenant-scoped** (`server.ts:2076-2081`).
2. `tenant_{t}_parcel_{id}_r{radius}_cat_{b64}` → `tenantId, parcelId, radiusMeters, categories, places, provider, fetchedAt: ISO, expiresAt: number(ms), createdAt: Timestamp` (`server.ts:2389-2399`).
3. `tenant_{t}_place_details_{placeId}` → `tenantId, placeId, payload, expiresAt: number(ms), createdAt: Timestamp` (`server.ts:2545-2551`).

**`areaSummaries/{tenantId}_{hash}`** (`server.ts:1847-1856`): `tenantId, parcelRef, evidenceHash, evidencePack, summary{…}, createdAt: ISO, classFreshness: {solar,zoning,osm,environmental,valuation,demographics}, accessCount: number`.

**`tenantQuotas/{tenantId}_{date}`** (`server.ts:1826-1835`): `tenantId, date, geminiCalls (increment), googleSolarCalls: 0, openAqCalls: 0, openMeteoCalls: 0, updatedAt`.

**`_api_cache/{key}`** (`server.ts:4093,4230,4399`): `payload: any, timestamp: number(ms)`; keys `solar_{lat5}_{lng5}` and two others; TTL 30 days compared at `:4067`.

**`tenant_invites/{CODE}`** (`server.ts:7111-7126`): `tenantId, tenantName, role, active: bool, usedCount: number, maxUses: number`, `lastUsedAt` added on redemption (`:7205`). Two invite codes are hardcoded in server source as auto-seed fallback.

**`impersonation_logs/{id}`** (`server.ts:7969-7972`): `adminUid, targetUid, timestamp`. **No tenantId, no action/justification/result field.**

### A3. Index requirements implied by queries

There is **no `firestore.indexes.json` anywhere in the repo** and no `indexes:` key in `firebase.json` (only `firestore.rules`, `firebase.json:2-4`). Composite indexes therefore exist only if created by hand in console. Queries that **require** a composite index (and whose code contains explicit "missing index" fallbacks, proving they are not provisioned):

| Collection | Query | Source | Fallback present |
|---|---|---|---|
| `project_evidence` | `where(projectId==) AND where(ownerUid==) ORDER BY createdAt DESC` | `src/hooks/useProjectEvidence.ts:76-80` | yes, `:86-95` |
| `project_evidence` | `where(propertyId==) AND where(tenantId==) ORDER BY provenance.capturedAt DESC` | `src/services/EvidenceEngine.ts:144-148` | yes, `:158-176` |
| `project_evidence` | `where(projectId==) AND where(tenantId==) ORDER BY provenance.capturedAt DESC` | `src/services/EvidenceEngine.ts:194-198` | yes, `:203-221` |
| `property_attachments` | `where(propertyId==) ORDER BY createdAt DESC` | `src/hooks/usePropertyAttachments.ts:71-74` | yes, `:79-93` |
| `spatial_findings` | `where(propertyId==) AND where(tenantId==) ORDER BY createdAt DESC` | `src/services/EvidenceEngine.ts:261-265` | yes, `:268-286` |

Equality-only multi-filter queries (no composite index needed; Firestore index-merges single-field indexes): `bookmarks`/`annotations`/`drawings`/`saved_views` `(tenantId, projectId[, targetId])`, `match_logs` `(ownerUid, read)` (`useNotifications.ts:57-60`), `match_logs` `(watchlistId, erfNumber)` (`watchlistAlerts.ts:144-146`), `erfs` `(erfNumber, allotmentArea)` (`useErfSearch.ts:322-327`), `user_profiles` `(tenantId)`, `imported_geojson` `(tenantId)`.
Single-field `orderBy('timestamp','desc')` queries (`audit_logs`, `diagnostics`) rely on the automatic single-field index — **but `diagnostics` docs written by `robustFetch` store `timestamp` as an ISO *string* (`src/lib/robustFetch.ts:60`), server-written audit entries also store `timestamp` as an ISO-8601 string (`AuditLogEntry`, `src/services/audit/AuditLogService.ts:84`), and the server's impersonation log stores `FieldValue.serverTimestamp()` (`server.ts:7972`); mixing string and Timestamp types in one ordered field yields a partial, type-bucketed ordering** — documents lacking the field are excluded from the ordered query entirely.

Not-required-but-used: `tenants/{t}/auditLogs` `orderBy('timestamp','desc') limit(50)` (`AuditTrail.tsx:68`), `/platform/auditLogs/entries` `limit(100)` (`SuperAdminAuditDashboard.tsx:71-72`).

### B. PostgreSQL / Drizzle — CURRENT (in code)

**Connection** (`src/db/index.ts`): `pg.Pool` + `drizzle-orm/node-postgres`. Env names: `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `CLOUD_SQL_CONNECTION_NAME`. Pool: `max:25`, `idleTimeoutMillis:30000`, `connectionTimeoutMillis:15000` (`:59-61`). Host resolution (`:65-72`): `/cloudsql*` passthrough; `NODE_ENV=production` **or** `SQL_HOST==='production-cloud-sql'` ⇒ `/cloudsql/<instance>`; else `SQL_HOST || 'localhost'`. Hardcoded default instance string `studio-77615614-4629c:asia-southeast1:urban-property-db` (`:65`) — the legacy AI-Studio project that `AGENTS.md §12` explicitly marks as *not current*. Pool is instantiated at module import (`:87`), so **every server start opens a pg pool even when SQL is unconfigured**; an `error` listener (`:90-92`) prevents crashes. `AGENTS.md §12`'s "POSTGRES_URL does not exist" is confirmed: `grep` finds it only in docs/README, never in code.

**Tables declared in `src/db/schema.ts`** (all 4, schema `public`):

| Table | Columns (name, type, nullability, default, constraint) |
|---|---|
| `users` | `id serial NOT NULL PRIMARY KEY`; `uid text NOT NULL UNIQUE`; `email text NOT NULL` (no length/`citext`/format constraint); `created_at timestamp NULL DEFAULT now()` |
| `property_notes` | `id serial PK`; `user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE`; `property_id text NOT NULL`; `title text NOT NULL`; `content text NOT NULL`; `color text NULL DEFAULT 'white'`; `is_archived boolean NOT NULL DEFAULT false`; `is_pinned boolean NOT NULL DEFAULT false`; `created_at timestamp NULL DEFAULT now()`; `updated_at timestamp NULL DEFAULT now()` |
| `field_observations` | `id serial PK`; `user_id integer NOT NULL → users(id) ON DELETE CASCADE`; `property_id text NOT NULL`; `observation_text text NOT NULL`; `risk_rating text NOT NULL` (**no enum/CHECK** — `schema.ts:74` comment claims `'low','medium','high'`); `lat text NULL`; `lng text NULL` (**text, not numeric — `schema.ts:75-76`**); `created_at timestamp NULL DEFAULT now()` |
| `property_leads` | `id serial PK`; `user_id integer NOT NULL → users(id) ON DELETE CASCADE`; `property_id text NOT NULL`; `client_name text NOT NULL`; `client_contact text NOT NULL`; `interest_level text NOT NULL` (no enum/CHECK); `notes text NULL`; `budget_zar integer NULL`; `created_at timestamp NULL DEFAULT now()` |

Relations declared (`schema.ts:96-124`): `users 1—N propertyNotes/fieldObservations/propertyLeads`. **No index of any kind is declared in the Drizzle schema** — not on `property_notes.property_id`, `user_id`, or the `is_pinned/created_at` sort pair. `users.uid` UNIQUE is the only non-PK constraint. `AGENTS.md §B` "index-before-query" is not satisfied on the SQL path: `getPropertyNotes` filters `property_id` and orders `is_pinned, created_at` (`operations.ts:124-125`) with no supporting index.

**Runtime usage:**
- `users` — used. `src/db/operations.ts:88-94` (`onConflictDoUpdate` on `uid`), `:212-226`, `:377-390`, `:511-524`; `server.ts:3094-3107`, `server.ts:7471`, `server.ts:7668-7690`, `server.ts:7836-7841`.
- `property_notes` / `field_observations` / `property_leads` — used only inside `src/db/operations.ts`, all gated by `isSqlActive() = !!process.env.SQL_HOST` (`operations.ts:52-54`).
- No other module imports `sqlDb`; `src/backend/vectorTiles.ts` etc. do not touch Postgres.

**Gating reality:** `AGENTS.md §12` states Cloud Functions/App Hosting deploys are separate and the Express API runs on Azure App Service. Nothing in the repo sets `SQL_HOST`; `.env` is unread. So whether SQL is live in production is **TBD**, and every SQL branch is currently a *degradation-by-default* path.

### B2. PostgreSQL — SQL/docs-only (NOT in code)

`src/db/postgres-planning-schema.sql` — **zero code references**. Verified: `grep -rl "postgres-planning-schema"` returns 11 files, all Markdown (AGENTS.md, `.claude/rules/municipal-valuation.md`, `.github/instructions/gis-and-valuation.instructions.md`, `docs/**`). Its own header claims it is "applied via drizzle-kit migrations" and that "Services import SQL strings from this file via pg client" — **neither is true**. Objects that exist only here:

| Object | Definition (line) | Runtime consumer |
|---|---|---|
| extension `postgis` | `:119` | none |
| enum `zoning_code` = `RES, COM, MU, IND, GB1, SR2-Commercial, LI` | `:126-128` | none |
| enum `risk_rating` = `low, medium, high` | `:129-131` | none |
| enum `valuation_tier` = `A..E` | `:132-134` | none |
| table `properties` | `:143-153`: `id serial PK`, `uuid uuid NOT NULL UNIQUE`, `user_id text NOT NULL` (= tenantId), `erf_number text NOT NULL`, `geom geometry(Point,4326) NOT NULL`, `zoning zoning_code NOT NULL`, `current_valuation_zar bigint NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()` | none |
| table `valuation_bands` | `:156-169`: `id serial PK`, `min_val_zar bigint NOT NULL`, `max_val_zar bigint NOT NULL`, `tier valuation_tier NOT NULL`, `residential_rate_factor numeric(6,4) NOT NULL`, `commercial_rate_factor numeric(6,4) NOT NULL`, `rebate_percent numeric(5,2) NOT NULL`, `fixed_water_zar numeric(10,2) NOT NULL`, `fixed_electricity_zar numeric(10,2) NOT NULL`, `fixed_refuse_zar numeric(10,2) NOT NULL`, `description text NULL`, `created_at timestamptz NOT NULL DEFAULT now()` — **no CHECK that min<max, no unique on tier** | none; the canonical bands live in TS (`COCT_TEMPORAL_VALUATION_BANDS`) |
| table `property_observations` | `:172-180`: `id serial PK`, `user_id text NOT NULL`, `property_id integer NOT NULL REFERENCES properties(id) ON DELETE CASCADE`, `observation_text text NOT NULL`, `risk_rating risk_rating NOT NULL`, `geom geometry(Point,4326) NULL`, `created_at timestamptz NOT NULL DEFAULT now()` | none — **note it collides conceptually with Drizzle's `field_observations`** |
| table `evidence` | `:183-196`: `id serial PK`, `property_id integer NULL REFERENCES properties(id) ON DELETE SET NULL`, `query text NOT NULL`, `inputs_json jsonb NOT NULL`, `outputs_json jsonb NOT NULL`, `origin text NOT NULL`, `result_type text NOT NULL`, `provenance text NOT NULL`, `version text NOT NULL DEFAULT '1.0.0'`, `tenant_id text NOT NULL`, `created_at/updated_at timestamptz NOT NULL DEFAULT now()` | none. Header `:108` claims "matches the Evidence interface in src/types/evidence-model.ts exactly" — it does not: the TS `provenance` is the same union but TS has **no `tenant_id`/snake_case** (`Evidence`, `src/types/evidence-model.ts:128-140`), and no code writes an `evidence` Firestore doc either (see gaps) |
| GiST indexes | `idx_properties_geom_gist` `:201`, `idx_property_observations_geom_gist` `:204` | none |
| btree indexes | `idx_evidence_property_id :207`, `idx_evidence_tenant_id :210`, `idx_evidence_version :213`, `idx_evidence_tenant_result :216`, `idx_properties_user_id :219`, `idx_properties_erf_number :222` | none |
| RLS | `ALTER TABLE … ENABLE ROW LEVEL SECURITY` `:234-236`; policy `tenant_isolation` on `properties`/`property_observations` (`user_id = current_setting('app.tenant_id',true)`) and `evidence` (`tenant_id = …`) `:240-251` | **no code ever executes `SET app.tenant_id`** — grep finds zero occurrences; and table owner bypasses RLS, so the policy is inert for the current connection role |
| functions | `compute_buffer(lng,lat,metres)` `:261-281` (guards metres 0<m<50000, EPSG range, Null Island; `IMMUTABLE STRICT`), `compute_valuation_rates(valuation_zar, zoning)` `:284-318` (retired 2026-10-28; hardcoded `0.0126`/`0.0063` at `:294-299`; `GREATEST(valuation-300000,0)`), `determine_zoning(code)` `:321-335`, `risk_score(lat,lng)` `:341-366` (`STABLE STRICT`, reads optional `public.flood_zones` / `public.fire_risk_polygons` via `to_regclass` guard) | none — every one of these has a TS twin: `SpatialComputationService` / `computeValuationMatrix` / `normalizeDealStage`-style mappers |

Tables `flood_zones` and `fire_risk_polygons` referenced by `risk_score` (`:348,353`) are **never created by any tracked SQL** — `to_regclass` guards make the function degrade to `'low'`.

`docs/data/pg-tenant-id-migration.sql` — self-declared **"P1 DRAFT — DOCUMENTED ONLY. DO NOT APPLY WITHOUT DBA REVIEW"** (`:46`). Contents: `ALTER TABLE users/property_notes/field_observations/property_leads ADD COLUMN IF NOT EXISTS tenant_id text` (`:51,55,60,65`) + 6 indexes (`idx_users_tenant_id :52`, `idx_property_notes_tenant_user :56`, `idx_property_notes_tenant_property :57`, `idx_field_observations_tenant_user :61`, `idx_field_observations_tenant_property :62`, `idx_property_leads_tenant_user :65`). RLS lines are commented out (`:73-77`). **Not applied, not referenced by any script, not reflected in `src/db/schema.ts`** — `operations.ts` selects no `tenant_id` column, so applying it would be inert.

### B3. Migration mechanism — effectively absent

- `drizzle-kit ^0.31.11` is declared in **`dependencies`, not `devDependencies`** (`package.json:81`) — shipped to the production runtime image.
- `src/db/drizzle.config.ts` sets `out: "./drizzle"`, `schemaFilter` documented as `public` (`:31`), credentials from `SQL_HOST`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` with fallbacks `'localhost'`/`'admin'`/`''`/`'postgres'` (`:63-67`).
- **The `./drizzle` directory does not exist** (`ls -la drizzle` → NO drizzle/ dir) ⇒ zero generated migrations committed.
- **No npm script invokes drizzle-kit.** `package.json:6-22` defines only: `dev, build, start, preview, seed, clean, lint, test:quality, security:scan, security:protect, prepare, deploy:hosting, deploy:azure, deploy:all, smoke`. There is no `db:push`, `db:generate`, `db:migrate`, or `db:studio`.
- `scripts/` contains no migration runner; the two `.sql` files are applied by hand at best. `src/db/postgres-planning-schema.sql:31` claims it is "Applied once via `drizzle-kit push` or `pgcli` by the deployment pipeline" — no deployment pipeline step does this (`scripts/deploy-azure.sh`, `scripts/deploy-firebase.sh` do not reference psql/drizzle).
- **Consequence:** `AGENTS.md §12` "Migration safety: version every migration" has no mechanism to satisfy it. Schema drift between `schema.ts` and the live DB is undetectable from the repo.

### C. Caching, storage, search

**C1. IndexedDB — 5 distinct databases (all `version 1`)**

| DB name | Object stores (keyPath / indexes) | Owner file | Wired to |
|---|---|---|---|
| `capewise_offline_db` | `layer_preferences` (keyPath `uid`), `sync_queue` (keyPath `id`, record `{id, uid, updates:any, timestamp:number}`) | `src/utils/preferencesIndexedDB.ts:46-63` | `src/contexts/useLayerPreferences.ts`, `src/hooks/useMapSessionPersistence.ts` |
| `capewise-vector-tiles-v1` | `tiles` (keyPath `tileKey`, record `{tileKey, data:ArrayBuffer,…}`), hit/miss metrics only | `src/hooks/useVectorTileCache.ts:25-50` | **nothing — zero importers (dead code)** |
| `capewise-cadastre-offline-v1` | `records` (keyPath `id`; indexes `erfNumber`, `suburb`, `shardKey` all non-unique), `geometries` (keyPath `id`), `shards` (keyPath `shardKey`) | `src/services/offlineCadastreService.ts:158-161,279-296` | `ComparableSalesFinder.tsx`, `OmniSearchPalette.tsx`, `workers/cadastreHydrationWorker.ts`, `useErfSearch.ts` |
| `cape-town-property-cache-db` | `properties`, `search_queries`, `project_assets` (all keyPath `key`, record `{key,data,timestamp}`; default TTL 24 h, expired rows deleted lazily on read) | `src/services/appCacheService.ts:45-77` | `src/hooks/useErfSearch.ts` only |
| `tile-cache-db` | `tiles` (keyPath `url`, index `timestamp`; record `{url, data:ArrayBuffer, timestamp, size}`; `MAX_SIZE = 500MB`, LRU eviction, touch-on-read via `store.put`) | `src/services/tileCacheService.ts:61-77` | `src/hooks/useOfflineTileFallback.ts` |

Record shapes for the cadastre cache (`offlineCadastreService.ts:60-92`): `OfflineParcelMetadata {id, objectId?, erfNumber, suburb, allotmentArea, municipality, address, zoningCode, zoningDescription?, zoningScheme?, valuationZar?, center:{lng,lat}, hasGeometry, shardKey, normalizedTokens:string[], provenance:'offline_cadastre', isOffline:true}`; `OfflineParcelGeometry {id, type:'Polygon'|'MultiPolygon', coordinates}`; `OfflineShardMetadata {shardKey, suburb, recordCount, hydratedAt:number, version:number}`. Cape Town bbox constant `minLng 18.2 / maxLng 19.1 / minLat -34.4 / maxLat -33.5` (`:120-123`).

**C2. Firestore offline persistence is NOT enabled.** `src/lib/firebase.ts:143-146` initialises `initializeFirestore(app, { experimentalForceLongPolling: !isLighthouseAudit, localCache: memoryLocalCache() }, customDbId)` — explicitly memory-only, so no Firestore IndexedDB cache. Database id resolves to `(default)` (`firebase-applet-config.json:6`; `src/lib/firebase.ts:114`). Emulator opt-in via `VITE_USE_FIREBASE_EMULATOR==='true'` on localhost, ports 18080/9099/9199 (`:158-165`).

**C3. Cache Storage / service worker** — `public/sw.js` (registered unconditionally at `src/main.tsx:140-142`):
- caches: `tile-cache-v1` (pattern `/\/api\/tiles\/|\/tiles\/|\/tile\/|\.pbf|\.mvt|MapServer|\/mosaic\//`), `proxy-search-cache-v1` (pattern `/\/api\/proxy|\/api\/search/`, GET only).
- Tiles: cache-first, 404 empty-blob offline fallback. API/search: **network-first with 3 attempts / 500 ms exponential backoff, cache fallback on failure**, 503 JSON on total miss.
- `install` → `skipWaiting()`; `activate` → `clients.claim()`; **no old-cache deletion** → versions accumulate. **No maxEntries/maxAge** → unbounded growth, and `/api/search` responses (tenant-filtered) are cached in a per-browser cache keyed only by URL+querystring.

**C4. Web Workers** — `src/workers/spatial.worker.ts`, `src/workers/cadastreHydrationWorker.ts`, bridged by `src/services/spatialWorkerBridge.ts`. Not a persistence surface but the cadastre worker is the writer into `capewise-cadastre-offline-v1`.

**C5. localStorage keys (exhaustive, literal)**

| Key | Purpose | Source |
|---|---|---|
| `vite-ui-theme` | theme `light│dark│system` | `src/contexts/ThemeContext.tsx:76,80,97,110,140`; `src/store/appStore.ts:78` |
| `capewise_map_session_state` | debounced(1000 ms) map session snapshot; `clearSession` removes it + all `capewise_layer_prefs_*` | `src/hooks/useMapSessionPersistence.ts:78,143-147,190` |
| `capewise_layer_prefs_{uid}` | flat JSON copy of the whole `userPreferences` doc (5 call sites: `:159,207,229,235,278`) | `src/contexts/useLayerPreferences.ts` |
| `capewise_cached_claims` | cached ID-token claims for offline identity | `src/contexts/AuthContext.tsx` |
| `capewise_last_token_refresh` | epoch ms of last refresh | `AuthContext` |
| `capewise_dev_user` | legacy dev-session key (`LEGACY_DEV_SESSION_KEY`) | `AuthContext.tsx:135` |
| `capewise_browse_mode` | `'admin'│'general'` | `src/contexts/useProfile.ts:205,213` |
| `capewise_onboarding_completed` | `'true'` | `src/pages/app/MapPage.tsx:1402,6710,6714` |
| `capewise_onboarded_{uid}` | per-user onboarding flag | `src/pages/app/*` |
| `capewise_tour_completed` | tour flag | UI |
| `capewise_active_parcel`, `capewise_active_parcel_id` | selected parcel | map UI |
| `capewise_map_legend_open` | UI toggle | map UI |
| `capewise_recent_activities` | activity feed | UI |
| `capewise_latency_telemetry_history` | request-latency history | `src/utils/*` |
| `capewise_maps_diagnostics_v1` | Google Maps diagnostics ring buffer | `src/utils/mapsDiagnostics.ts:73` |
| `capewise_analytics_consent` | GA4 consent state (POPIA) | `src/types/analytics.ts:105`; `services/analytics/ga4AnalyticsHelper.ts:105,114` |
| `capewise_parcel_salt` | POPIA parcel-hash salt | `src/types/analytics.ts:104`; `services/analytics/parcelHashSalt.ts:70,91` |
| *(no `capewise_watchlist_{…}` key)* | watchlist state is Firestore-backed, not localStorage | `src/hooks/useWatchlists.ts:101` (`watchlists` collection) |
| `gmp_quota_{tenantId}_{YYYY-MM-DD}` | per-day GMP call counter (mirrors Firestore) | `src/hooks/useQuotaMonitor.ts:72,117` |
| `gmp_quota_limit_{tenantId}` | cached quota ceiling | `useQuotaMonitor.ts:74` |
| `workspace_active_project_id` | active project; default `'proj-default-workspace'` | `src/contexts/WorkspaceContext.tsx:72,100,110,139` |
| `workspace_active_tenant_id` | active tenant | `WorkspaceContext.tsx:76,81` |
| `layerPanelOpenGroups` | UI panel state | `src/components/map/LayerPanel.tsx` |
| `recentPropertySearches` | recent searches (`RECENT_SEARCHES_KEY`) | `src/hooks/useRecentSearches.ts:40` |
| `gis_layers_cache_key` | legacy layer cache marker (removed on clear) | `src/**` |

> **Caveat (2026-11-29):** the `capewise_watchlist_{…}` row above is a tombstone, not a live key — its only writer (`src/hooks/usePropertyWatchlist.ts`) was deleted. "Exhaustive, literal" therefore covers the keys that exist today plus this one documented absence; the `capewise_watchlist_` prefix appears nowhere else in the repository.

**sessionStorage keys:** `capewise_session_deals` (offline deal mirror, `src/hooks/useDeals.ts:65`), `capewise_latency_events`/event ring (`STORAGE_KEY` in a telemetry module).

**C6. Azure Blob** — container from `AZURE_STORAGE_CONTAINER` (default `'app-uploads'`), account from `AZURE_STORAGE_ACCOUNT` or parsed `AccountName=` from `AZURE_STORAGE_CONNECTION_STRING` (`server.ts:5520-5529`). Path scheme built client-side: `users/{uid}/{namespace}/{Date.now()}_{sanitizedFileName}` where sanitisation strips `[^a-zA-Z0-9._-]`→`_` and truncates to 180 chars (`src/types/storage.ts:76-82`); `AZURE_USER_PATH_PREFIX='users/'`; `MAX_UPLOAD_BYTES = 100 MiB` (`storage.ts:71`). Server guard `assertUserBlobPath` (`server.ts:5531-5538`) rejects paths containing `..`, not starting `users/{callerUid}/`, or longer than 1024. SAS: **blob-level**, `startsOn = now−5 min`, `expiresOn = now+15 min`, permissions `cw` for write / `r` for read, `contentType` pinned (≤255 chars) on write, signed with `StorageSharedKeyCredential` only (`server.ts:5569-5592`). Rate limit 200 req/15 min/IP (`server.ts:5509-5517`). Delete endpoint `DELETE /api/storage/azure/blob` uses `deleteIfExists` (`server.ts:5620`). 503 + setup guide when unconfigured.

**C7. Firebase Storage** — `storage = getStorage(app)` (`src/lib/firebase.ts:156`); provider `firebaseStorageProvider` writes the same `users/{uid}/{ns}/{ts}_{name}` path via `uploadBytes`/`getDownloadURL`/`deleteObject` (`src/lib/storage/firebaseStorageProvider.ts:53-64`). **No custom metadata (`tenantId`) is attached on upload**, yet `storage.rules:13` gates cross-user reads on `resource.metadata.tenantId == request.auth.token.tenantId` and `:15-20` validates `request.resource.metadata.tenantId` — so the tenant-scoped read clause can never match a Firebase-provider object. `storage.rules:5-8` makes `avatars/{userId}/**` world-readable. Selection: `VITE_STORAGE_PROVIDER==='azure' ? 'azure' : 'firebase'` (`src/types/storage.ts:84-87`), i.e. **firebase is the code default** while `AGENTS.md §12` states the bucket is not provisioned and azure is the only working path; `useStorage.ts:96` keeps a fallback-to-Firebase that "cannot succeed".

**C8. Algolia** — index names: client `PROPERTIES_INDEX = VITE_ALGOLIA_INDEX_NAME || 'properties_index'` (`src/lib/algolia.ts:58`); server `ALGOLIA_INDEX_NAME || 'properties_index'` (`server.ts:1172`); backend barrel `properties_index` + `properties_index_autocomplete` (`src/backend/algolia.ts:99-100`). Client is a **lite** client, and falls back to a mock that calls `/api/search` unless `!isDev && !isPlaceholderApp` (`src/lib/algolia.ts:120-122` — placeholder App ID `VBESLI6BG1` hard-blocklisted). Facet filter contract: `buildAlgoliaFilters(tenantId, extra)` emits `tenantId:<v> AND <extra>` (`:61-66`).
Index record shape (from the Firestore trigger `src/backend/indexingTrigger.ts:70-93`, trigger source `tenants/{tenantId}/properties/{propertyId}`):
`indexRecord = { objectID, tenantId, name, suburb, city, bedrooms, bathrooms, propertyType, features[], status, location{lat,lng}|null, _geoloc{lat,lng}|null, searchText, updatedAt:number(ms) }`;
`autocompleteRecord = { objectID, tenantId, name, suburb, city, searchPrefix: string[] }`. PII (`address.street`, `price`) is deliberately excluded (`:57`). Facets are set in `src/backend/algolia.ts:68-90` (`attributesForFaceting`). Failure path → `dead_letter_queue` doc `{type:'algolia_index_failure', tenantId, propertyId, error, createdAt, status:'pending'}` (`indexingTrigger.ts:185-192`) plus `_jobs` `{type:'tile_recompute', tenantId, affectedPoint, createdAt, status:'pending'}` (`:214-221`). **This entire trigger is unwired**: the deployed Functions entry point `functions/src/index.ts:80-82` exports only `onPropertyCreated/onPropertyUpdated` (watchlist alerts), `gisAgent`, `validateInviteCode`; `src/backend/index.ts` is imported by nobody. ⇒ **no indexing trigger exists in production code paths**; `/api/search` reads Firestore (`erfs`) instead (`server.ts:1240-1270`).

**C9. Env names (names only, never values)** — data-layer surface: `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`, `CLOUD_SQL_CONNECTION_NAME`, `NODE_ENV`; `VITE_FIREBASE_{API_KEY,APP_ID,AUTH_DOMAIN,DATABASE_ID,MESSAGING_SENDER_ID,PROJECT_ID,STORAGE_BUCKET}`, `VITE_FIRESTORE_EMULATOR_PORT`, `VITE_USE_FIREBASE_EMULATOR`; `VITE_ALGOLIA_APP_ID`, `VITE_ALGOLIA_SEARCH_KEY`, `VITE_ALGOLIA_INDEX_NAME`, `ALGOLIA_APP_ID`, `ALGOLIA_API_KEY`, `ALGOLIA_ADMIN_KEY`, `ALGOLIA_INDEX_NAME`; `AZURE_STORAGE_CONNECTION_STRING` (server-only), `AZURE_STORAGE_ACCOUNT`, `AZURE_STORAGE_CONTAINER`, `VITE_AZURE_STORAGE_CONTAINER`, `VITE_STORAGE_PROVIDER`; `VITE_API_BASE_URL`, `VITE_ADMIN_EMAILS`, `VITE_FIREBASE_AI_{PROVIDER,INITIALIZATION_MODE,DEFAULT_MODEL}`.

---

## Facts

1. FACT `firestore.rules:187-190` — `system/{docId}` is world-readable (`allow read: if true`) and never client-writable; it is used for connection health pings.
2. FACT `firestore.rules:82-91` — `isSuperAdmin()` derives exclusively from the `superadmin`/`role` claims; no rule reads `request.auth.token.email`. Enforced statically by `scripts/security-guardrails.test.ts:350-362`.
3. FACT `firestore.rules:176-184` — `isSelfEscalatingCreate()` denies self-create when `isSuperAdmin==true`, privileged `role`, any privileged entry in `roles[]`, or a non-null/non-empty `tenantId`; privileged alias set is `['super_admin','superadmin','tenant_admin','owner']` (`:162-164`).
4. FACT `firestore.rules:204,217` — create on `users/{uid}` and `user_profiles/{uid}` requires `isOwner(uid) && isRequestUidMatch() && (isSuperAdmin() || !isSelfEscalatingCreate())`.
5. FACT `firestore.rules:205-210,218-223` — self-update pins `role`, `isSuperAdmin`, and `tenantId` to stored values; only `super_admin` may change them.
6. FACT no `firestore.indexes.json` exists (`find` → 0 results) and `firebase.json` has no `indexes` key — composite indexes are not declared as code.
7. FACT `src/contexts/useLayerPreferences.ts:99,153,294` — `userPreferences/{uid}` is the sole Firestore preference path; it is written via `updateDoc` with `updatedAt: serverTimestamp()` and created via `setDoc` with `createdAt`+`updatedAt`.
8. FACT `src/pages/app/MapPage.tsx:2149,2247,2262,2277,2299` — the five preference-sync effects (`defaultViews`, `opacities`, `mapTheme`, `baseMap`, `viewState`) each write inside a `setTimeout(..., 2000)`.
9. FACT `src/pages/app/MapPage.tsx:2290-2296` — viewState sync is epsilon-gated at ±0.0001 lat/lng and ±0.1 zoom before scheduling the 2000 ms debounce.
10. FACT `src/hooks/useMapSessionPersistence.ts:78,190` — the localStorage session mirror uses key `capewise_map_session_state` and is declared subordinate: "Firestore userPreferences is the conflict winner" (`:44-45,56-57`).
11. FACT `src/lib/firebase.ts:143-146` — Firestore client uses `memoryLocalCache()`; no on-device Firestore persistence is enabled.
12. FACT `src/db/index.ts:55-83` — pg pool `max:25`, `idleTimeoutMillis:30000`, `connectionTimeoutMillis:15000`; pool is constructed at import time (`:87`).
13. FACT `src/db/index.ts:65` — `CLOUD_SQL_CONNECTION_NAME` defaults to `studio-77615614-4629c:asia-southeast1:urban-property-db`, a project `AGENTS.md §12` designates legacy/non-current.
14. FACT `src/db/schema.ts:43-93` — exactly 4 tables (`users`, `property_notes`, `field_observations`, `property_leads`), zero declared indexes, zero CHECK constraints, zero enums, all FKs `ON DELETE CASCADE` to `users(id)`.
15. FACT `src/db/schema.ts:75-76` — `field_observations.lat`/`lng` are `text`, not numeric.
16. FACT `src/db/drizzle.config.ts:61` — `out: "./drizzle"`; the directory does not exist; `package.json:6-22` contains no drizzle-kit script.
17. FACT `package.json:81` — `drizzle-kit` is a production `dependency` (not devDependency).
18. FACT `src/db/operations.ts:52-54` — every SQL branch is gated on `!!process.env.SQL_HOST`.
19. FACT `src/db/operations.ts:185-203` + `209-247` — `savePropertyNote` writes Firestore **first (unconditional)**, then SQL when active; `getPropertyNotes` reads SQL **first**, falling back to Firestore (`:107-133`).
20. FACT `src/db/operations.ts:257-276` — `deletePropertyNote` deletes the Firestore doc whenever the id is a string, and deletes SQL only if `parseInt(id)` is not NaN. The HTTP handler always supplies a string (`server.ts:5707-5722`), so SQL rows survive Firestore deletes whenever the Firestore id is non-numeric.
21. FACT `src/db/operations.ts:198` — `isArchived:false` is hard-coded on write; no code path ever sets `isArchived` true (the "archive" verb in the `operations.ts:253` comment is unimplemented).
22. FACT `src/db/operations.ts:64-67` — `applyRequesterScope` filters rows by `userUid` unless `scope.isSuperAdmin`, denying empty `userUid` by default.
23. FACT `src/db/operations.ts:135,188,259,310,356,442,490` — `property_notes`, `field_observations`, `property_leads` exist as **both** Firestore collections and Postgres tables, with the same names.
24. FACT `src/db/postgres-planning-schema.sql` has zero references from any `.ts`/`.tsx`/`.sh`/`.mjs` file; all 11 referencing files are Markdown.
25. FACT `src/db/postgres-planning-schema.sql:201-205` — the only GiST spatial indexes in the repo (`properties.geom`, `property_observations.geom`); both are SQL-artifact-only.
26. FACT `src/db/postgres-planning-schema.sql:294-299` — `compute_valuation_rates` hard-codes `0.0126`/`0.0063` inside SQL, matching the disclosed `AGENTS.md §5` debt list (which enumerates `postgres-planning-schema.sql:299` but not 294-299). **Retired 2026-10-28:** the function is absent from the current schema; the historical measurement is retained.
27. FACT `src/db/postgres-planning-schema.sql:240-251` — RLS policies key off `current_setting('app.tenant_id', true)`; no code anywhere issues `SET app.tenant_id`.
28. FACT `docs/data/pg-tenant-id-migration.sql:46` — the file is marked "P1 DRAFT — DOCUMENTED ONLY. DO NOT APPLY WITHOUT DBA REVIEW"; `tenant_id` appears in no Drizzle column definition (`src/db/schema.ts`).
29. FACT `src/services/EvidenceEngine.ts:243,261,270` writes/reads `spatial_findings` via the **client** SDK; `firestore.rules` has no `spatial_findings` match ⇒ default-deny.
30. FACT `src/types/evidence.ts:67-83` — `VerifiedEvidenceItem` has no `ownerUid`, but `firestore.rules:391` requires `create: if isRequestOwnerMatch()` (`request.resource.data.ownerUid == request.auth.uid`) for `project_evidence`.
31. FACT `src/services/EvidenceFindingService.ts` performs no Firestore/`localStorage` write — grep for `collection|setDoc|addDoc|localStorage` in that file returns zero hits; the evidence workbench is in-memory only.
32. FACT no code ever writes a Firestore `evidence` collection; `createEvidence()` (`src/types/evidence-model.ts:142-166`) returns an object consumed in-process by `DatasetAdapterService.ts:211` and `ParcelPotentialService.ts:111`.
33. FACT `src/hooks/useOSINTVerification.ts:72` writes `importedGeoJsonLayers/{layerId}/features/{featureId}` while `src/hooks/useTenantData.ts:160` writes `imported_geojson/{layerId}/features/{featureId}`; only the snake_case path is rule-guarded (`firestore.rules:375-386`).
34. FACT `server.ts:7969-7972` — `impersonation_logs` documents carry only `adminUid`, `targetUid`, `timestamp`; `src/pages/app/ImpersonationLogsPage.tsx:61` reads the collection from the client and `firestore.rules` has no match for it, so `:67-72` substitutes hardcoded fake log rows.
35. FACT `server.ts:4759-4766` — `gis_reports` docs carry `status, query, userId, phase, createdAt` (no `ownerUid`), while `firestore.rules:418` grants read only via `isDocOwner()` (`resource.data.ownerUid`); `src/components/ai/GisAgentPanel.tsx:172` polls that doc from the client.
36. FACT `server.ts:1514` reads cache key `${tenantId}_${evidenceHash}` (hex of a request-derived SHA-256) while `server.ts:1847` writes `${tenantId}_${finalHash}` (hex of the server-derived evidence-pack hash at `:1723`) — two different keys for one cache.
37. FACT `server.ts:1535` compares `data.evidenceHash === inputHash` where `inputHash` is an `ArrayBuffer` (`:1509`) and the stored value is a hex string (`:1850`) — the comparison can never be true.
38. FACT `server.ts:1752-1762` — tenant AI quota is 50 Gemini syntheses/day keyed `${tenantId}_${YYYY-MM-DD}`, returning HTTP 429 with `quotaExceeded:true`.
39. FACT `server.ts:1826-1835` — the quota `set(...,{merge:true})` re-writes `googleSolarCalls:0`, `openAqCalls:0`, `openMeteoCalls:0` on every increment.
40. FACT `server.ts:2076-2081` — the `nearby_*` `placeCache` document is **not** tenant-scoped and stores `results`; the two later `placeCache` shapes (`:2389`, `:2545`) are tenant-scoped and store `places`/`payload`.
41. FACT `server.ts:5569-5584` — Azure SAS is blob-scoped with `startsOn = now−5min`, `expiresOn = now+15min`, permissions `cw` (write) or `r` (read).
42. FACT `server.ts:5531-5538` — `assertUserBlobPath` enforces `users/{callerUid}/` prefix, rejects `..`, caps length at 1024.
43. FACT `src/types/storage.ts:84-87` — `resolveStorageProviderId()` defaults to `'firebase'` unless `VITE_STORAGE_PROVIDER==='azure'`; `src/hooks/useStorage.ts:96` falls back to Firebase, which `AGENTS.md §12` says is not provisioned.
44. FACT `storage.rules:5-8` — `/avatars/{userId}/**` is `allow read: if true` (public).
45. FACT `storage.rules:13` requires `resource.metadata.tenantId` for cross-user reads, but `src/lib/storage/firebaseStorageProvider.ts:53` calls `uploadBytes(ref, file)` with no metadata argument.
46. FACT `functions/src/index.ts:80-82` — the deployed Functions barrel exports only `onPropertyCreated`, `onPropertyUpdated`, `gisAgent`, `validateInviteCode`. `src/backend/indexingTrigger.ts`'s `indexPropertyTrigger` is not exported and `src/backend/index.ts` has zero importers.
47. FACT `functions/src/watchlistAlerts.ts:103` — `checkWatchlists` loads **every** watchlist document (`db.collection('watchlists').get()`, no filter/limit) per property write, then issues a per-watchlist existence query (`:144-146`).
48. FACT `src/jobs/job-system.ts` has zero importers outside itself (`grep -rln` → only the file); the `jobs` collection is therefore never written by application code.
49. FACT `src/hooks/useSecureWrite.ts` and `src/hooks/useTenantDb.ts` have zero consumers; `useTenantDb.ts` is the only module that auto-injects `tenantId`/`ownerUid` into writes.
50. FACT `src/lib/safeFirestore.ts:222-254` — `setDoc` waits for auth (`:227`), sanitises, logs, and computes `tenantId` (`:229`) but does **not** inject `tenantId`/`ownerUid` into the payload; it only logs the claim.
51. FACT `src/lib/safeFirestore.ts:211-217` (super-admin resolution) includes `isAdminEmail(effectiveUser.email) || isAdminEmail(claims.email)` at `:216` — an email-address fallback for client-side admin gating, while the equivalent email clause was deliberately removed from `firestore.rules` (`firestore.rules:61-67`). `src/lib/adminEmails.ts` supplies the list.
52. FACT `firestore.rules:425-430` — `participatory_submissions` has full CRUD rules; `grep` finds no code reference to that collection.
53. FACT `firestore.rules:266-270` — `tenants/{t}/system_internal/auditLogs/{logId}` is guarded; no code path writes it (the audit writers target `tenants/{t}/auditLogs` and `platform/auditLogs/entries`).
54. FACT `src/components/admin/SoftDeleteManager.tsx:88-91` queries `user_profiles` with `where('deletedAt','!=',null)`; `grep -rn "deletedAt"` across `src/`, `server.ts` shows **no writer** ever sets `deletedAt`/`deletedBy` — only this component's restore path (`:137-140`) clears them.
55. FACT `src/services/AuditService.ts:72-100` — the browser performs no direct audit write; `logAction` requires an authenticated Firebase session and POSTs to `/api/admin/audit-log`, throwing when there is no session or the response is non-2xx.
56. FACT `server.ts:2885` (route) → `src/services/audit/AuditLogService.ts:200-221` — the server stamps actor uid/email/role, `req.ip` and user agent from the verified token/request (the client `ipAddress` field is unused), writes tenant scope to `tenants/{t}/auditLogs/{logId}` and platform scope to `platform/auditLogs/entries/{logId}` via Admin SDK, and answers HTTP 500 when `logEvent(..., { strict: true })` did not persist. The legacy `__platform__/superadmin/auditLogs/{logId}` collection has no writer (read-only historical).
57. FACT `src/lib/tenancy.ts:140-175` — `createTenant()` writes `tenants/{t}` (rule: `create: if isSuperAdmin()`) and then `updateDoc(users/{uid}, {tenantId, role:'owner'})` (rule: self-update pins `role` and `tenantId`) — both are denied for a normal client. The function also has zero callers.
58. FACT `src/lib/tenancy.ts:203-241` — `addMemberToTenant()` creates a `users/{autoId}` doc with `tenantId` + `role` set (`:220-231`) — precisely the `isSelfEscalatingCreate()` deny shape (`firestore.rules:176-184`), and `removeMemberFromTenant()` (`:268-281`) sets `role: null`, which the update rule also forbids. Both are wired to live UI (`src/pages/app/TenantAddUserPage.tsx:82`, `TenantUsersPage.tsx:115`).
59. FACT `src/hooks/useDeals.ts:161` — new deal `tenantId` falls back through `deal.tenantId → user.tenantId → activeProject.tenantId → 'tenant_companya'`, and `:160` sets `ownerUid` to `'guest-analyst'` when signed out.
60. FACT `src/hooks/useDrawings.ts:151` / `useAnnotations.ts:169` / `useProjects.ts:135` / `useSavedMaps.ts:157` / `useBookmarks.ts:152` — all stamp `tenantId: user.tenantId || user.uid`, i.e. when the claim is absent the tenant partition becomes the user's uid.
61. FACT `src/hooks/useDrawings.ts:148` stores `geometry` as a JSON **string**, while `src/hooks/useAnnotations.ts:177` stores geometry as a nested object (after `sanitizeForFirestore`).
62. FACT `src/hooks/useImportedGeoJsonLayers.ts:73-77` — inside an `onSnapshot`, each layer doc triggers a separate `getDocs` on its `features` subcollection (N+1 read).
63. FACT `server.ts:1260-1266` — `/api/search` local fallback reads `erfs` **unbounded** (`db.collection('erfs').get()`) when no `tenantId` is supplied; `server.ts:4509` similarly reads `property_data` with no limit.
64. FACT `server.ts:4552` — the tile builder reads `erfs.limit(500)`; the seeded `erfs` docs (`scripts/seed.ts:341-412`) have no `coordinates` field, which the builder requires (`:4554`).
65. FACT `scripts/seed.ts:273-288` — the seeder writes plaintext `{email,password,uid,role,tenantId}` records to `seeded_credentials.json` and `credentials_export.md` at repo root, and logs `[SEED_CRED] … Pass: …` (`:303-305`). Both files exist on disk and are gitignored (`.gitignore:21-22`), `git ls-files` count 0.
66. FACT `public/sw.js` registers two Cache Storage buckets and performs no version pruning; `/api/search` and `/api/proxy` GET responses are cached.
67. FACT `src/hooks/useVectorTileCache.ts` is imported by nobody (`grep -rln useVectorTileCache` → only the file itself).
68. FACT `src/functions/gisAgent.ts:68` writes Admin-SDK docs at `agentState/{userId}` — `src/functions/` is not the deployed source root (`firebase.json:9-10` → `functions/`) and has no importers.
69. FACT `scripts/security-guardrails.test.ts:278-284` asserts that `resolveRequesterIdentity` reads `/users` **before** `/user_profiles`; `server.ts:450` implements that order.
70. FACT `docs/security/firestore-tenant-scoping.md §3` mandates `/tenants/{tenantId}/{projects,drawings,preferences}/…` nesting; every actual write in `src/**` targets flat top-level collections with a `tenantId` field.
71. FACT `src/utils/firestoreDiagnostics.ts:248,270` runs `query(collection(db,'saved_projects'), limit(3))` and `query(collection(db,'drawings'), limit(3))` **without** a `tenantId` filter, while logging `allowedByRule:true` only on success.
72. FACT `src/pages/app/FeatureVerificationPage.tsx:178-185` logs "Accessing Firestore path /tenants/{tenantId}/drawings/" although it queried the flat `drawings` collection, and reports `status:'success'` irrespective of `snap.size`.
73. FACT `server.ts:7058-7066` and `7194-7202` write `layer_preferences/{uid}` in a shape (`ownerUid/lastBasemap/opacityOverrides/layerOrder`) that `LayerPreferences` (`src/contexts/useLayerPreferences.ts:64-78`) does not model.
74. FACT `src/backend/vectorTiles.ts:73` reads `tenants/${tenantId}/properties` — a path with no rule and no client consumer; the whole `src/backend/` tree is unreferenced.

---

## Partially Implemented / Stubs / Gaps

**Dual-write integrity**
1. `property_notes`/`field_observations`/`property_leads` are simultaneously Postgres tables and Firestore collections with different ID spaces (`serial` vs auto-id string). Delete only ever removes one side (Facts 20). Reads prefer SQL, writes prefer Firestore — a note deleted while SQL was active reappears when SQL is down, and vice versa.
2. `field_observations.lat/lng` typed `text` in Postgres (`schema.ts:75-76`) but written as strings from the API with no numeric validation; the SQL artifact's `property_observations.geom geometry(Point,4326)` is a third, incompatible representation.
3. `AGENTS.md §4`'s cited FACT range `MapPage.tsx:2072-2241` no longer bounds the five effects, which now end at `:2308` — the cited line range is stale (behaviour itself verified correct).

**Rules / reachability gaps (client paths that cannot work)**
4. `spatial_findings` — written by client SDK with no rule (Facts 29). `EvidenceEngine.queryFindingsByProperty` likewise denied.
5. `project_evidence` — the `EvidenceEngine` write shape lacks `ownerUid`, so `create: isRequestOwnerMatch()` denies it (Facts 30), while the `useProjectEvidence` hook shape lacks `tenantId`, so `EvidenceEngine.queryEvidenceBy*` (which filters `tenantId ==`) can never match hook-written docs. The two writers are mutually unreadable.
6. `importedGeoJsonLayers` (camelCase) — rule-denied path fork (Facts 33).
7. `impersonation_logs` — rule-denied client read, silently replaced by hardcoded fake audit rows (Facts 34).
8. `gis_reports` — rule-denied client poll of server-written docs (no `ownerUid`) (Facts 35).
9. `_diagnostics_health_check_/ping` — rule-denied read probe (path not in rules).
10. `tenants/{t}/users/{uid}`, `tenants/{t}/properties/{pid}` — no rule, Admin-only; correct but undocumented.
11. `src/lib/tenancy.ts` membership/role mutations are structurally denied by the anti-escalation rules yet are wired to live tenant-admin pages (Facts 57-58) — the RBAC UI can only fail.
12. `participatory_submissions` and `tenants/{t}/system_internal/auditLogs` are rules with no data model, no writer, no reader.
13. `SoftDeleteManager` presents a soft-delete console over a field no code writes (Facts 54); the "deleted" list is permanently empty, and the restore path writes fields into profiles that other reads ignore.
14. `audit_logs` has a super-admin-only read rule and **no writer at all** — `RBACDiagnosticView.tsx:97` reads it and falls back to fabricated rows (`:100-108`).

**Dead / unwired persistence code**
15. `src/backend/**` (indexing trigger, Algolia admin client, vector tiles, search API) — zero importers; the Algolia indexing path therefore has no live trigger (Facts 46).
16. `src/jobs/job-system.ts` (`jobs` collection), `src/hooks/useSecureWrite.ts`, `src/hooks/useTenantDb.ts`, `src/hooks/useVectorTileCache.ts` (`capewise-vector-tiles-v1`), `src/functions/gisAgent.ts` (`agentState`) — all unreferenced.
17. `source_catalog`, `property_data`, `suburbs`, `feature_flags` — read-only or write-only halves with no counterpart: `source_catalog` is queried (with a hardcoded 300-line fallback list in `useSourceCatalog.ts`) but never written; `property_data` is queried but never written; `suburbs`/`feature_flags` are seeded but never read.
18. `evidence` (Firestore `evidence/{id}` and the Postgres `evidence` table) — the model exists (`src/types/evidence-model.ts`), the Postgres DDL exists, and neither is persisted by any code (Facts 32).
19. `ai_configurations` writes by `standard_user` are denied by rule (`write: if isSuperAdmin() || hasRole('tenant_admin')`) but only `console.warn`ed (`src/lib/firebaseAi.ts:346-348`).

**Index & query hygiene**
20. Five composite indexes are required and none are declared (A3); each affected call site carries a try/catch "index missing" fallback, converting an infrastructure gap into a silent full-scan-then-sort in the browser.
21. Unbounded reads: `erfs` (`server.ts:1263,1266`), `property_data` (`:4509`), `watchlists` (`watchlistAlerts.ts:103`), `user_profiles` (`server.ts:7486`, `SuperAdminUsersPage.tsx:84`), `tenants` (`server.ts:5890` limit 100 — bounded).
22. `tenants/{t}/system_internal/quotaUsage` grows one new top-level field per calendar day, forever, in a single document (1 MiB doc ceiling).

**Search-index shape**
23. `properties_index_autocomplete` is only produced by the unwired trigger; no live code path populates it, and `PROPERTIES_AUTOCOMPLETE` is not referenced by any client.

---

## Risks & Weaknesses

1. **Tenant identity collapse.** `tenantId: user.tenantId || user.uid` (60) plus `decoded.tenantId ?? decoded.uid` (`server.ts:1506`) means a claim-less session silently creates a *personal* tenant partition keyed by uid. Cross-device continuity depends on claims, and any claim regression silently forks each user's data. The literal `'tenant_companya'` default in both `useDeals.ts:163` and `server.ts:3080` pins unclaimed users to a specific seeded tenant.
2. **`users`/`user_profiles` mirror drift.** Three writers produce `role: string` vs `roles: string[]` (Facts / A2). Rules pin only `role` and `roles[]`-privilege on *create*, so an onboarding-written doc carrying only `roles:['owner']` can be self-updated freely for the `role` field, which the server then re-reads at `server.ts:7291` region as an identity signal. `AGENTS.md §6` says "claims first, profile second"; `server.ts:450-462` honours that, but the profile fallback also accepts `d.isSuperAdmin === true` (`:459-462`) — a field the client can legitimately write when it was created by super-admin path.
3. **Client-side admin shortcut by email.** `src/lib/safeFirestore.ts:113-120` treats `isAdminEmail(claims.email)` as super-admin-equivalent for UI gating after the same signal was deliberately removed from rules. The client is not the trust boundary, but this re-introduces the forged-email pattern at the UI/`window` level and diverges from the enforced invariant.
4. **Area-summary cache is write-only** (Facts 36-37): every `/api/gemini` `areaSummary` miss bills a Gemini call, evades the cache, and accumulates an unbounded `areaSummaries` document set. Quota (50/day) is the only brake, and quota failures are swallowed (`:1765-1767`, "Non-blocking"). **Superseded (VQ-004, `dae28217`):** the gate no longer swallows failures — it now fails CLOSED. The decision lives in `src/server/quota/tenantQuotaGuard.ts`: an unreadable counter blocks the billed call with 503 `TENANT_QUOTA_UNAVAILABLE`, and a failed increment is surfaced as 503 `TENANT_QUOTA_RECORD_FAILED` via `sendSafeError` (gate wired at `server.ts:2170-2270`, inside `POST /api/gemini`). Regression tests: `scripts/pbi-vq004-tenant-quota-failclosed.test.ts`.
5. **Tenant data in shared caches.** `placeCache` shape #1 is not tenant-scoped (Facts 40) and the service worker caches `/api/search` + `/api/proxy` responses (66) — both violate `AGENTS.md §E` ("never cache user/tenant-specific data in shared stores").
6. **Fabricated observability.** Hardcoded impersonation logs (34), hardcoded `audit_logs`/`diagnostics` fallback rows (`RBACDiagnosticView.tsx:78-83,100-108`), hardcoded `projectCount:6/drawingsCount:14/activeTasks:19` (`TenantDashboard.tsx:93-96`), and `FeatureVerificationPage` success reporting (72) mean several "verified" admin screens can display non-events as facts.
7. **No migration mechanism** (16-17). Any schema change is manual DDL against a live Azure-adjacent Cloud SQL instance with no versioning, no rollback artifact, and no way to detect drift — directly contradicting `AGENTS.md §12` migration safety.
8. **SQL pool always constructed** (12): a mis-set `SQL_HOST` produces a permanently erroring pool plus a `console.log` of host/user/database at startup (`src/db/index.ts:74-81`), and `hasPassword` boolean leaks configuration state into logs (values not logged — acceptable, but the host/user/database triple is PII-adjacent infra detail in stdout).
9. **RLS is inert** (27): policies exist only in an unapplied SQL artifact and depend on a session GUC no code sets; the connecting role is the table owner, which bypasses RLS by design (acknowledged in `postgres-planning-schema.sql:226-232`). Tenant isolation in Postgres is therefore entirely application-side — and the app never writes `tenant_id` (28).
10. **POPIA/PII surface.** Firebase Storage metadata-based tenant reads can never match (45), avatar objects are world-readable (44), audit logs embed `actorEmail`, and `property_leads.clientName`/`clientContact` are stored in **both** Firestore and Postgres with no scrubbing path (the `scrubParcelData` guard applies only to parcel payloads).
11. **Seeder writes plaintext credentials** into repo-root files and stdout (65). Files are gitignored, so the leak is local-disk/log-scoped, but `npm run seed` is a documented script (`package.json:11`).
12. **Two parallel valuation definitions.** The canonical TS `coctFY2025()` path and the SQL `compute_valuation_rates` (26) hardcode the same factors differently and cannot be reconciled; because the SQL is unapplied, the risk is latent, not active. **Retired 2026-10-28:** the SQL function was removed; only the TS path remains.
13. **N+1 and O(N·M) write amplification** in `useImportedGeoJsonLayers` (62) and `checkWatchlists` (47): a bulk property import fires one query + one existence read per watchlist, unbounded by tenant.

---

## Doc-vs-Reality Divergences

| Doc claim | Reality |
|---|---|
| `README.md:129,178,374` — Postgres configured through `POSTGRES_URL` | `POSTGRES_URL` appears in no code/config (confirmed by grep); the contract is `SQL_HOST`/`SQL_USER`/`SQL_PASSWORD`/`SQL_DB_NAME` (`src/db/index.ts:49-52`). `AGENTS.md:209` and `.github/instructions/backend-api.instructions.md:9` both say this and both forbid introducing it. |
| `docs/security/firestore-tenant-scoping.md §3` — "all tenant-authored records must reside under `/tenants/{tenantId}/…`" | All tenant-authored records live in **flat top-level collections** with an embedded `tenantId` field; only `roles`, `config`, `auditLogs`, `system_internal/quotaUsage`, `users/{uid}/mapPresets`, `properties` are nested. The doc's own rules sample (`isAuthenticated/getTenantId/getRole/isSuperAdmin`) is not the shipped helper set (`firestore.rules:74-184`). |
| `src/db/postgres-planning-schema.sql:9-10,31-36` — "applied via drizzle-kit migrations"; "services import SQL strings from this file via `pg` client" | No drizzle-kit script exists, no `./drizzle` dir exists, and no file references the SQL (24). |
| `src/db/postgres-planning-schema.sql:108` — "`evidence` table … matches the `Evidence` interface in `src/types/evidence-model.ts` exactly" | TS `Evidence` (`:128-140`) has camelCase `tenantId`/`createdAt`/`updatedAt` and a `provenance` union; SQL has `tenant_id`, `updated_at` absent from TS, plus `id serial`. Not exact. |
| `src/types/evidence-model.ts:10-11,34-35,57-60` — "stored in Firestore under `evidence/{evidenceId}`"; "written to Firestore alongside the property record" | No code reads or writes an `evidence` Firestore collection (32). |
| `AGENTS.md §4` FACT cite `MapPage.tsx:2072-2241` | Effects live at `:2149/:2247/:2262/:2277/:2299-2308`; the cited window truncates the last two. Behaviour (2000 ms, `clearTimeout`, epsilon guards, Lighthouse gating) verified correct. |
| `AGENTS.md §5` debt list enumerates `postgres-planning-schema.sql:299` | Hardcoded `0.0126` also sits at `:294,295,296,297,298` and `0.0063` at `:299`; `:299` is the residential `ELSE`. Line set is under-stated. Function retired 2026-10-28. |
| `AGENTS.md §12` — "Azure Blob offload (active in production) … the Firebase Storage bucket is NOT provisioned, so azure is the only working upload path" | Consistent with `storage.ts:84-87` default `'firebase'` and `useStorage.ts:96` Firebase fallback — i.e. the code default is the path the doc says cannot work (also self-documented in `src/types/storage.ts:44-45` "Keep firebase as the default"). |
| `src/hooks/useTenantData.ts:162-163` comment "Limit to first 100 features" | Code slices `features.slice(0, 500)` (`:164`). |
| `src/db/operations.ts:253` — "4. Archive, Delete, or Update a Note" | `deletePropertyNote` only deletes; `isArchived` is never set; there is no update function in the module. |
| `src/lib/tenancy.ts:6-8`/`firestore.rules:35-44` comment referencing "AGENTS.md §3" for tenancy | Role/tenancy policy is `AGENTS.md §6`; §3 is the projection mandate. Rule-file cross-refs point at a stale section number (also `:60`, `:110`, `postgres-planning-schema.sql:111`). |
| `src/pages/app/FeatureVerificationPage.tsx:180` — "Accessing Firestore path /tenants/{tenantId}/drawings/" | Queries flat `drawings` (72). |
| `AGENTS.md §1`/`§13`-era statements that the Express API host is the only server | Holds; `src/backend/` is a second, unreferenced serverless implementation (46) that could be mistaken for live infrastructure. |

---

## Open Questions

1. Is `SQL_HOST` set in the deployed Azure App Service environment? Determines whether the Postgres tables are live or dormant, and whether the dual-write divergence in Facts 19-21 is an active production defect. Not resolvable from the repo (`.env` unread).
2. Which Firestore composite indexes actually exist in `capewise-fd-dev`? The per-call-site fallbacks (A3) prove they were missing at authoring time; there is no artifact recording a later creation.
3. Is `firestore.rules` deployed to `(default)` only, and is there any second Firestore database in the project? `firebase.json` has no `databases`/multi-db config; `firebase-applet-config.json` pins `(default)`.
4. What is the intended authoritative user doc — `users/{uid}` or `user_profiles/{uid}`? Three writers disagree on `role` vs `roles[]`, and `AGENTS.md §6` presumes a single "profiles in Firestore `/users/`".
5. Is `tenants.currentUsers`/`maxUsers` meant to be enforced? Only `src/lib/tenancy.ts` (partly dead) reads it, and the live provisioning path never writes it.
6. Were `participatory_submissions`, `evidence`, `source_catalog`, `property_data`, `agentState`, `jobs` intended for a planned phase, or are they abandoned? No roadmap artifact found by concept grep in this pass.
7. Does any operational runbook apply `src/db/postgres-planning-schema.sql` manually? `docs/operations/planning-runbook.md` names the file; the SQL is not reachable from `npm run` or CI.
8. Is the `studio-77615614-4629c:asia-southeast1:urban-property-db` default (Facts 13) still reachable, or a dead pointer that will hang the pool for 15 s on every production boot?
9. Should `properties_index_autocomplete` exist at all, given the indexing trigger is unwired — is search served purely from Algolia (production) with objects indexed out-of-band by an unknown process?
10. What is the retention policy for `areaSummaries`, `placeCache`, `_api_cache`, `diagnostics`, `match_logs`, `system_events`? Only `placeCache`/`_api_cache` have a soft `expiresAt` field; nothing deletes expired docs (`deletePropertyNote`-style cleanup absent), so these grow monotonically.
11. Is `spatial_findings` intended to be server-written (Admin) or client-written? The engine uses the client SDK, the rules omit it, and `src/types/evidence.ts` has no `tenantId` field on `SpatialFinding` even though `EvidenceEngine` injects one.
12. Which storage provider is authoritative for *existing* objects — are there Firebase-hosted blobs to migrate (`server.ts:5626-5627` comment says "copy, don't move", no migration code found)?
13. Should `gis_reports` gain `ownerUid`/`tenantId` (server side) or should polling move behind `/api` (client side)? Both halves exist in different forms (`server.ts` vs `functions/src/gisAgent.ts`).
14. Is the `impersonation_logs` schema sufficient for POPIA/audit review — no action type, no justification, no start/end pairing, no tenant — or is `AuditService`'s `impersonation_start`/`impersonation_end` (`AuditService.ts:51`) the intended record of reference?
15. Are `seeded_credentials.json` / `credentials_export.md` (Facts 65) ever copied into a shared location or committed from another machine? Files are gitignored here; not verifiable from the repo.
