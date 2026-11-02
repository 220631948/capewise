<!--
FILE: docs/integration/qfield-pilot/B-verified-architecture-audit.md
PURPOSE: Verified CapeWise architecture audit — existing functionality, gaps, dependencies, risks, and blockers relevant to the QField/GISCARTA/Picterra integration investigation.
LAST-VERIFIED: 2026-11-01
CHANGE NOTES:
  - 2026-11-01: Created from repository inspection (grep + file reads). All claims carry file:line evidence or are labelled ASSUMED/BLOCKED.
-->
# Deliverable B — Verified CapeWise Architecture Audit

**Scope:** Evidence relevant to integrating QField offline surveying, GISCARTA web GIS, and/or Picterra AI into CapeWise.  
**Evidence class:** FACT = cited to `file:line` or probe command + date; PROPOSED = architectural recommendation; ASSUMED = requires confirmation; BLOCKED = insufficient access.

---

## 1. Existing capability inventory (VERIFIED)

| Capability | Evidence | Status |
|---|---|---|
| React 19 + Vite ^8.3.5 frontend | `package.json:126` | VERIFIED |
| Tailwind v4 + MapLibre GL JS | `package.json` + `src/index.css` (tokens) | VERIFIED |
| Express 5 API in `server.ts` (bundles to `dist/server.cjs`) | root `AGENTS.md` §1, §12 | VERIFIED |
| Firebase Auth + Firestore `(default)` | `.firebaserc`, `firebase.json`, root `AGENTS.md` §12 | VERIFIED |
| Azure Blob storage (account `capewisefddev`, container `app-uploads`) as the only working upload path | root `AGENTS.md` §12 | VERIFIED |
| Firebase Storage bucket NOT provisioned | root `AGENTS.md` §12 | VERIFIED |
| App Service disk is ephemeral | root `AGENTS.md` §12 | VERIFIED |
| PostgreSQL via Drizzle (`SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD`); `POSTGRES_URL` does NOT exist | `src/db/AGENTS.md`, root `AGENTS.md` §12 | VERIFIED |
| Firestore-first durable write + best-effort SQL mirror (`isSqlActive()` gating) | `src/db/AGENTS.md`, `src/db/operations.ts` | VERIFIED |
| 3-role custom-claim model: `super_admin` / `tenant_admin` / `standard_user` | root `AGENTS.md` §6 | VERIFIED |
| `field_observations` table stub (serial id, text lat/lng, risk_rating; no UUID/photos/QA/sync provenance) | `src/db/schema.ts:67-78` | VERIFIED |
| `field_observations` live read path: Firestore collection + SQL mirror via `getFieldObservations` | `src/db/operations.ts:282-392` | VERIFIED |
| `field_observations` live write path: Firestore doc + best-effort SQL upsert | `src/db/operations.ts:304-392` | VERIFIED |
| PostGIS declared as target (`CREATE EXTENSION postgis`) but NOT verified enabled on provider | `src/db/postgres-planning-schema.sql:112`; root `AGENTS.md` §12; `docs/DEPLOYMENT.md` | VERIFIED (declared); BLOCKED (enabled?) |
| `test:quality` suite exists (no `npm test`); CI runs eslint + tsc + build + security | root `AGENTS.md` §11, `.github/workflows/ci.yml` | VERIFIED |
| `security:scan` (gitleaks) + `security:gate` + `governance:gate` + `docs:links` all defined in `package.json` | root `AGENTS.md` §11 | VERIFIED |
| Nested `AGENTS.md` registry includes `src/db/`, `src/agent-core/`, `src/components/`, `src/mcp/`, `src/server/`, `docs/`, `docs/planning/`, `functions/` | root `AGENTS.md` §20.3 | VERIFIED |
| `src/db/AGENTS.md` database invariants (pool 25, GiST indexes, bounded LIMIT, Drizzle-only) | `src/db/AGENTS.md` | VERIFIED |

## 2. QField / GISCARTA / Picterra presence

grep for `qfield|giscarta|picterra` across the repository returned **zero matches** (case-insensitive, all file types).

- No prior spec, queue item, capability entry (`CAP-*`/`FEAT-*`), ADR, or script references any of the three products.
- `docs/planning/15-NEXT-WORK-QUEUE.md` contains no QField/GISCARTA/Picterra work item; `PBI-032` remains #1 in `NOW READY` (archival feasibility dossier).
- `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` (CAP-* register) contains no field-survey or offline-sync capability.

**Conclusion:** QField, GISCARTA, and Picterra are entirely absent from CapeWise. Integration is greenfield. Nothing is "already implemented" for these three workstreams.

## 3. Gaps relevant to the QField pilot

| Gap | Evidence / assessment | Blocker? |
|---|---|---|
| No inspection/observation schema with UUID, photos, QA state, sync provenance | `src/db/schema.ts:67-78` lacks these columns | YES — must add tables (Deliverable E) |
| No import package ingestion route or service | grep found no `/api/commercial/...` field-import route; only `POST /api/permitwise/...` dossier routes | YES — must build (Deliverable F) |
| No QA state machine for observations | No inspection QA states exist; `field_observations` has `risk_rating` only | YES — must build (Deliverable F) |
| No photo/document storage for observations | Firebase bucket unprovisioned; App Service disk ephemeral; Azure Blob is only path | YES — must design (Deliverable F) |
| No offline basemap or survey-zone packaging | No QGIS project, no QFieldSync config, no offline raster assets | YES — must build (Deliverable D) |
| No survey zone / parcel-zone association | No `survey_zones` table; parcels have no `survey_zone_id` | YES — must add (Deliverable E) |
| No QA reviewer UI/workspace | No `/qa/inspections` route or component | YES — must build (Deliverable F/H) |
| No field package attestation/manifest validation | No import validation service exists | YES — must build (Deliverable F) |

## 4. Dependencies and constraints

- **Persistence split:** Firestore is the durable source of truth; PostgreSQL is a best-effort mirror gated by `isSqlActive()`. Any new observation tables must follow this invariant unless the owner approves making observations the first Postgres-authoritative domain (interview decision #4 = Firestore-first + SQL mirror).
- **Storage:** Azure Blob is the only working upload path; `.env` must set `VITE_STORAGE_PROVIDER=azure` in production. Photo archives must target Blob, not App Service disk (ephemeral) or Firebase bucket (unprovisioned).
- **Auth:** Firebase ID tokens; 3 custom claims only. Adding a `qa_reviewer` claim would touch `firestore.rules` + `server.ts` enforcement triangle (security-sensitive; deferred per interview decision #13).
- **GIS:** PostGIS is a target, not confirmed enabled. `docs/DEPLOYMENT.md` explicitly forbids assuming PostGIS availability. Spatial validation for imports may initially be client-side (Turf.js) or deferred until PostGIS is confirmed.
- **Git state:** Current branch `feat/pbi-038-consent-use-prerequisite-engine` has uncommitted changes to `index.html` and `src/pages/app/MapPage.tsx` (left by a cut-off Antigravity session). QField pilot work must use a fresh worktree and must not touch these files.

## 5. Risks and blockers

| ID | Risk | Severity | Mitigation |
|---|---|---|---|
| R-B1 | PostGIS not confirmed enabled on `SQL_*` provider | High | Phase 0 probes `SQL_HOST`/extension; spatial validation starts client-side (Turf.js) |
| R-B2 | CoCT Open Data erf licence may prohibit offline device redistribution | High | Phase 0 registers DATA-xxx research item; fallback = synthetic parcels |
| R-B3 | Uncommitted changes on current branch could conflict with pilot worktree | Medium | Pilot uses isolated worktree; no touch of `index.html`/`MapPage.tsx` |
| R-B4 | No `npm test`; `test:quality` is the only wired suite | Low | Run `npm run test:quality` + gates per §11 |
| R-B5 | QField/QGIS/QFieldSync version compatibility unverified | Medium | Pin versions (decision #26); verify combination before Phase 2 |

## 6. Audit verdict

**CapeWise has no existing QField/GISCARTA/Picterra integration.** The repository contains a live but minimal `field_observations` stub (serial-keyed, no photos/QA/sync provenance) served by a Firestore-first + SQL-mirror persistence layer, with Azure Blob as the only working storage. All inspection-schema, import-pipeline, QA-state-machine, offline-packaging, and QA-UI surfaces are greenfield. The pilot is additive-only (parallel new tables) and does not require modifying the existing `field_observations` read/write paths.

**Next:** Deliverable E (data contract) and Deliverable D (QGIS/QFieldSync config) define the greenfield surfaces; Deliverable F (import + QA) builds the pipeline.
