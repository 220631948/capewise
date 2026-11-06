<!--
FILE: docs/archive/seed-materials/solar-storage-intelligence/pack/03_ARCHITECTURE_AND_SCHEMA.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 03 | Architecture, API and persistence

## Repository-first integration decision

The prior CapeWise direction uses web GIS, TypeScript/React/Next.js, Python modelling, PostgreSQL/PostGIS, Martin MVT, MapLibre and containerized services. **This package does not assume those components are currently present in the accessible repository.** The first agent action is to inventory deployed code, reuse existing conventions, and record proposed differences in an ADR. The connected GitHub repository-list call returned zero repositories; no repository modifications were possible from this run.

## Target boundaries

```mermaid
flowchart LR
 C[Customer web/mobile] --> W[Authenticated CapeWise API]
 W --> P[(PostgreSQL + PostGIS)]
 W --> T[Approved vector tile cache / Martin]
 W --> J[Versioned assessment jobs]
 J --> Y[PVGIS/Open Weather adapters]
 J --> M[PV, shade, storage model]
 J --> R[Regulatory + tariff rules]
 Y --> E[(Evidence, source snapshots, licences)]
 M --> A[(Immutable assessment results)]
 R --> A
 A --> X[Report assembler]
 W --> X
 Z[Human regulatory approver] --> R
 Z --> E
```

### Components

- **Web/UI**: Next.js/React TypeScript and MapLibre; dynamic layers; roof-polygon drawing, import flow and provenance popover. Use accessible keyboard navigation.
- **API**: Use existing CapeWise service conventions; only if absent, propose Python FastAPI module for `/solar` and `/energy` with OpenAPI contract.
- **Spatial**: PostgreSQL/PostGIS, geometry validation and spatial indexes, UTM 34S for local metric areas, WGS84 for API coordinates.
- **Async jobs**: background workers; deterministic retries, keyed by source version + inputs + algorithm version; no paid queue assumed.
- **Scientific routines**: `pvlib` for sun position and PV calculations where practical, PVGIS for externally sourced generation baseline, optional rasterio/GDAL for open-licence terrain and obstacles; SciPy optimization later.
- **Rules and documents**: relational provenance tables, exact original URLs, versioned human-approved rule extraction; text retrieval with citation spans, not freeform uncited legal conclusions.
- **Security**: per-tenant isolation, protected/private electricity interval data, retention and deletion settings, file scanning, upload size limit, no leakage into public spatial tiles.

## Suggested relational tables

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE TABLE solar_source (
  id uuid PRIMARY KEY,
  source_key text NOT NULL UNIQUE,
  publisher text NOT NULL,
  url text NOT NULL,
  licence_code text NOT NULL,
  licence_proof_url text,
  commercial_use_status text NOT NULL CHECK (commercial_use_status IN
    ('APPROVED','PENDING_REVIEW','NONCOMMERCIAL_ONLY','RESTRICTED','DENIED')),
  attribution text,
  verified_at timestamptz,
  valid_from date,
  valid_to date,
  content_sha256 text
);
CREATE TABLE solar_site (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  label text,
  centroid geography(Point,4326) NOT NULL,
  footprint geometry(MultiPolygon,4326),
  footprint_source_id uuid REFERENCES solar_source(id),
  supplied_by text CHECK (supplied_by IN ('CITY','ESKOM','OTHER','UNKNOWN')) DEFAULT 'UNKNOWN',
  ownership_status text CHECK (ownership_status IN ('OWNER','TENANT','OTHER','UNKNOWN')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX solar_site_centroid_gix ON solar_site USING gist (centroid);
CREATE INDEX solar_site_footprint_gix ON solar_site USING gist (footprint);
CREATE INDEX solar_site_tenant_idx ON solar_site (tenant_id);
CREATE TABLE solar_scenario (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  site_id uuid NOT NULL REFERENCES solar_site(id),
  inputs jsonb NOT NULL,
  input_schema_version text NOT NULL,
  source_snapshot_refs jsonb NOT NULL,
  model_version text NOT NULL,
  tariff_version_id uuid,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX solar_scenario_site_idx ON solar_scenario (tenant_id,site_id);
CREATE TABLE solar_assessment (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  scenario_id uuid NOT NULL REFERENCES solar_scenario(id),
  result jsonb NOT NULL,
  evidence_manifest jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('ORIGINAL','SUPERSEDED','CORRECTED','WITHDRAWN')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE energy_tariff_version (
  id uuid PRIMARY KEY,
  authority text NOT NULL,
  plan_key text NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  rules jsonb NOT NULL,
  source_id uuid NOT NULL REFERENCES solar_source(id),
  review_status text NOT NULL,
  reviewer_id uuid,
  reviewed_at timestamptz,
  UNIQUE (authority,plan_key,effective_from)
);
CREATE TABLE regulatory_rule_version (
  id uuid PRIMARY KEY,
  jurisdiction text NOT NULL,
  topic text NOT NULL,
  predicate jsonb NOT NULL,
  outcome jsonb NOT NULL,
  source_id uuid NOT NULL REFERENCES solar_source(id),
  effective_from date,
  effective_to date,
  approved_at timestamptz,
  reviewed_by uuid
);
```

*SQL is illustrative; apply via the project's migration tooling and add existing tenant FK/RLS policies rather than running in production verbatim. Immutable report versions and event logs must follow CapeWise governance.*

## API contracts (proposal, not yet live)

- `GET /api/solar/data-sources`: approved layer registry, licences, attribution, available versions.
- `POST /api/solar/sites`: accept `Point` and **user consent**, roof polygon optional; validate bounds, geometry and tenant.
- `GET /api/solar/sites/{id}/context`: approved polygons, estimates, provider status/unknown.
- `POST /api/solar/scenarios`: validate roof, PV sizing, hour load time zone, tariff identity and export eligibility.
- `POST /api/solar/assessments`: idempotent job creation; return request ID and queued state.
- `GET /api/solar/assessments/{id}`: result + provenance + uncertainty and warnings.
- `GET /api/solar/assessments/{id}/report`: signed authenticated report retrieval.
- `GET /api/solar/regulations?site_id=...&use_case=...`: current approved legal rules and external evidence links.
- `GET /api/energy/tariff-plans?authority=...&date=...`: dated approved plans.
- `POST /api/energy/simulations`: deterministic load/PV+battery interval sim, no implicit optimization.

### Sample assessment response

```json
{
  "assessment_id": "<uuid>",
  "source_access": "OPEN_LICENSED_ONLY",
  "status": "PRELIMINARY",
  "supply_authority": "UNKNOWN",
  "yield": {"annual_kwh": null, "reason": "Not calculated"},
  "shade": {"method": "UNAVAILABLE", "confidence": "NONE"},
  "savings": {"amount_zar": null, "reason": "No verified tariff or load"},
  "red_flags": ["Confirm electricity distributor", "Professional roof and electrical inspection required"],
  "evidence_manifest": []
}
```

## Critical access-control rules

1. A tenant may see only its own user-defined site polygons, bills, quotes and generated private reports. Public downloaded open datasets may be shared in read-only common schema.
2. User-provided bill uploads are private and encrypted per system design; strip meter IDs and addresses from logs.
3. Agents get read-only discovery by default; paid service connections, Git writes, customer communications and publication require human approval.
4. Asynchronous re-runs never overwrite an earlier published assessment; append new version + supersession link.
5. `commercial_use_status != APPROVED` prevents materialization in commercial user output, including any cached style or raster.
6. Report generation must fail closed if the source licence or tariff effective date is unresolved for material results.

## Performance goals for a pilot (engineering targets, not measured)

- Map first interactive response under 3 seconds on a typical broadband connection and graceful 2G/3G fallback.
- API input and provenance lookups under 500 ms p95 locally (subject to deployment baseline).
- External science API calls queued and cached with retries/timeouts, never block UI indefinitely.
- 8760 intervals per scenario tested for bounded memory and deterministic output.
- Serve approved tile layers without accidentally hotlinking or caching licence-restricted data.
