<!--
FILE: docs/operations/planning-runbook.md
PURPOSE: Operations or runbook document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Urban Planning Intelligence — Operations Runbook

**Scope:** `/app/planning` studios, `/api/planning/*`, jobs, datasets, agent runtime.
**Invariants:** EPSG:4326 `[lng,lat]`; Null-Island rejected; raster below vector; viewport debounce >= 2000ms; tenant isolation end-to-end.

## 1. Dataset registration

1. Verify licence/terms, custodian, refresh date, source CRS, geometry sample, version, health.
2. Add adapter entry via `DatasetAdapterService` (ArcGIS Feature Service, WFS, GeoJSON, GeoPackage, vector tiles, raster ref, Firestore, PostGIS, upload). Use `outSR=4326`, bounded bbox, `resultRecordCount` paging.
3. Register metadata in `src/types/dataset-registry.ts` shape; record version + `lastUpdated`.
4. Confirm attribution surfaces in UI evidence drawers.
5. If a source is unreachable: mark capability `awaiting registered source` in UI — never fabricate data.

Live baseline (2026-09-04): services6 Property/0 + Zoning/0; esapqa ODP_SPLIT parking/rail/roads/dev-zones/overlays/libraries/health/parks/MyCiTi. Proxied via `/api/proxy` (allowlist: exact-or-subdomain, 403 otherwise).

## 2. Migrations

- Planning PostGIS: `src/db/postgres-planning-schema.sql` — SRID 4326, GiST + tenant/version indexes, owner-safe RLS via `app.tenant_id`. Needs a privileged role once for `CREATE EXTENSION postgis`. Never log `SQL_PASSWORD`.
- Always version migrations; never manual undocumented schema changes.

## 3. Jobs & agent

- States: queued → running → validating → completed / completed-with-warnings / failed / cancelled (`cancelJob` is cooperative; worker unimplemented).
- Agent allowlist: 12 tools (`ALLOWED_PLANNING_TOOLS`); deny patterns for shell/SQL/fetch/roles/approvals. Budget caps: params 20KB, buffer 5km, queries 100 rows, evidence 50 items.
- Activity log: `PlanningAgentRuntime.getActivityLog(tenantId)` (tenant-partitioned, bounded per-tenant with LRU tenant eviction); surfaced in PlanningPage panel.

## 4. Auth & tenancy

- Production planning APIs require verified Firebase Bearer tokens (401 otherwise); header identity works only when Admin SDK is unconfigured (local dev).
- Firestore: role fixity (`role`/`tenantId`/`isSuperAdmin` checks), tenant-scoped `jobs`, `gis_reports`, `participatory_submissions`, `deals`, `userPreferences` (owner-only reads).
- Rate limits: planning 60/min; agent execute payload 20KB; participatory 5/min per tenant-project; attachment URLs https-only.

## 5. Troubleshooting

| Symptom | Likely cause | Action |
|---|---|---|
| Layer shows 0 + error banner | Upstream ODP down/token | Banner carries retry; erf falls back to dashed DEMO parcels (badged, never live) |
| `Systems degraded` health chip | CCT probe 200-with-error JSON | Check EGISViewer status; DEMO fallback active |
| 401 on `/api/planning/*` | Missing/invalid Bearer | Sign in; dev without Admin SDK uses headers |
| 403 TENANT_MISMATCH | Header tenant ≠ claim tenant | Align `x-tenant-id` with authenticated tenant |
| Report stuck generating | Single-await service | Cancel gates commit only; retry |
| Seed endpoint 500 | Admin SDK uninitialized | Provide service-account/emulator creds; otherwise expected `{seeded:false}` 200 path |

## 6. Privacy (POPIA)

Service-request and participatory pipelines aggregate (grids/suburbs/wards) and strip PII (emails/phones → redacted) before display; exact household complaint locations never public; submissions default `pending_review`; AI summaries never replace originals.
