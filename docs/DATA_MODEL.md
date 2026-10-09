<!--
FILE: docs/DATA_MODEL.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Data Architecture and Logical Model

**State:** Schema discovery required. This document states domain contracts and a candidate logical model; it **does not** claim particular table/collection names exist.

## Known data stores (reported)

| Store | Reported role | Confirmation needed |
|---|---|---|
| Firestore | App documents and some tenant/user/project data | Current collections, rules, ownership and index definitions |
| PostgreSQL + Drizzle | Relational data layer; migration underway | Migrations, actual table names, authoritative writes, PostGIS availability |
| Azure Blob | Private document/report artifacts | Container policy, keying, access, retention and audit |
| BigQuery | Analytics/external data client | Datasets and PII handling |
| Algolia | Search/index service | Exact indexed entities, tenant isolation and retention |

**Do not declare Firestore or PostgreSQL authoritative for a specific entity until the active repository confirms it.**

## Candidate conceptual entities (PROPOSED, mapped to current code later)

```mermaid
erDiagram
  TENANT ||--o{ TENANT_MEMBERSHIP : has
  USER ||--o{ TENANT_MEMBERSHIP : joins
  TENANT ||--o{ PROJECT : owns
  TENANT ||--o{ ANALYSIS_JOB : scopes
  PROJECT ||--o{ PROJECT_PARCEL : includes
  PARCEL ||--o{ PROJECT_PARCEL : referenced_by
  PARCEL ||--o{ EVIDENCE_RECORD : has
  PARCEL ||--o{ ANALYSIS_JOB : subject_of
  ANALYSIS_JOB ||--o{ REPORT_VERSION : generates
  REPORT_VERSION ||--o{ EVIDENCE_RECORD : cites
  TENANT ||--o{ USAGE_ENTRY : charged_for
  TENANT ||--o{ ENTITLEMENT_GRANT : has
```

Logical relationship only; no claim about normalized implementation or storage ownership.

| Domain entity | Required conceptual fields / invariants |
|---|---|
| Tenant and membership | Stable tenant ID, user ID, role, membership state, issuer/source; never trust client-supplied role |
| Parcel | Stable official identifier, jurisdiction, geometry with CRS and source, source retrieval time |
| Evidence record | Type, source URI/identifier, retrieved and effective timestamps, tier, license, confidence/unknowns, immutable source reference |
| Zoning rule version | Jurisdiction, DMS/MPBL amendment/version, effective date, zoning classification, primary/consent use, assumptions |
| Valuation snapshot | Valuation roll, cycle/date, category, amount, tariff version, calculation and derived-rate metadata |
| Comparable observation | Source, sale date, price, unit type, quality flags and licensed redistribution rights |
| Analysis job | Tenant, actor, parcel reference, operation, input hash, algorithm/version, status, results/warnings |
| Report version | Tenant, source snapshot IDs, generated timestamp, template version, hash algorithm/digest, artifact reference, legal caveat |
| Usage entry / entitlement | Tenant, feature, billable units, idempotency key, adjustment/reversal link, plan version, UTC timestamp |

## Geospatial data invariants

- GeoJSON coordinates in WGS84/EPSG:4326: **longitude then latitude**.
- Validate coordinate bounds, real study-area expectations and geometry topology; never generate coordinates from missing values.
- Distances and areas must use an explicit metric/geodesic method and return method, unit and precision metadata.
- Ensure geometry source attribution, updates and invalidation can be traced into cached analyses/reports.
- Keep a golden regression dataset of Cape Town fixtures for reprojection, directionality and area calculation.

## Data integrity and lifecycle rules

1. Define one owner and one write path per conceptual entity; avoid silent dual-write drift.
2. Immutable evidence references and report source snapshots survive source updates.
3. Any cross-store projection records upstream version/revision, last sync and failure handling.
4. Tenant-scoped records and report blobs cannot be read by other tenants.
5. Personally identifying owner/contact data requires a documented lawful basis, access controls, minimization and retention policy.
6. Public municipal datasets and licensed provider data must have separate export rights and attribution rules.
7. Cache age must be visible for time-sensitive rates, valuation and zoning outputs.

## Migration inventory: complete from repository

| Entity / collection | Current owner | Target owner | Writers | Readers | Backfill status | Rollback | Evidence path |
|---|---|---|---|---|---|---|---|
| `RESEARCH_REQUIRED` | TBD | TBD | TBD | TBD | TBD | TBD | TBD |

**No destructive migration** without backup, integrity checks, dual-read/cutover plan, and tested rollback.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
