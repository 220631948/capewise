<!--
FILE: docs/decisions/ADR-0019-property-identity-and-cadastral-lineage.md
PURPOSE: Candidate ADR establishing the property identity model and cadastral subdivision lineage.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Candidate Architecture Decision Record)
-->

# ADR-0019: Property Identity, SG26 Code & Cadastral Subdivision Lineage

- **Status:** Proposed (Gate 2 Pending)
- **Decision date:** 2026-10-14
- **Owners:** GIS Architect, Senior Data Engineer
- **Related issues/specs:** `ENAB-020`, `FEAT-PERM-001`, `FEAT-PERM-003`, `PBI-033`
- **Evidence:** `src/services/cadastre/`, `src/db/postgres-planning-schema.sql`, Seed Briefs 07, 08

## Context

In South African land registration, a "property" is not a simple street address or a static spatial polygon. Urban real estate development introduces four distinct and conflicting concepts of property identity:
1. **Cadastral Parcel (Erf / Farm Portion):** The legal cadastral land unit surveyed by a registered Professional Land Surveyor and approved by the Surveyor-General (SG), uniquely identified by a 26-character Surveyor-General code (`SG26`, e.g. `C01600070000102900000`).
2. **Development Site / Assembly:** A commercial aggregation of multiple adjacent cadastral parcels (e.g. Erven 1029, 1030, and 1031 assembled for a consolidated residential scheme).
3. **Proposed Subdivision / Sectional Scheme:** A forward-looking, unproclaimed planning scheme where an existing parent erf is divided into 10 new portions or sectional title units that do not yet exist in the official municipal GIS roll.
4. **Historical Parcel Lineage:** An erf that was subdivided or consolidated in the past, whose historical boundaries remain relevant for title deed restrictive conditions, heritage baseline ages, and conveyancing chain-of-title audits.

Seed briefs 07 and 08 treat properties as generic flat rows (`property_id: UUID`) with a single latitude/longitude. Relying on street addresses or coordinates causes catastrophic disambiguation errors when erven are subdivided or renumbered.

Confirmed Decision #7 mandates: **"Property identity ADR pending: distinguish properties, cadastral parcels, development sites, proposed subdivisions and historical parcel lineage."**

## Decision drivers

1. **Unambiguous Legal Grounding:** South African Deeds Registries Act (Act 47 of 1937) and Land Survey Act (Act 8 of 1997) require SG26 keying for statutory property identification.
2. **Support for Assemblies (`CAP-007`):** Commercial developers assess assembled development sites across multiple erven simultaneously.
3. **Temporal Lineage:** Municipal zoning by-laws (DMS 2015) apply rules based on when an erf was legally proclaimed.
4. **Forward Subdivision Feasibility:** PermitWise must permit users to draw proposed subdivision lines over an existing erf and evaluate zoning compliance for the proposed child portions before formal survey.

## Considered options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A: Street Address / Lat-Lng Centroid Keying** | Familiar to end-users; easy to search. | Street names change; multiple erven share one street number; sectional titles break; completely unviable for statutory conveyancing or planning submissions. | REJECTED: Legally invalid for land use planning. |
| **B: Single Flat Entity Table (`properties`)** | Simple relational schema. | Cannot model multi-parcel assemblies, cannot model proposed unapproved subdivisions, destroys historical lineage when parcels consolidate. | REJECTED: Inadequate for property development workflows. |
| **C: Hierarchical Identity Model: SG26 Cadastre + Assembly + Lineage DAG (Recommended)** | Legally exact; models 1:N and N:M assemblies; preserves historical parent-child lineage; enables forward subdivision simulation. | Requires graph/relational structure in PostgreSQL (`cadastral_parcels`, `development_sites`, `cadastral_lineage_edges`). | **PROPOSED**: The only legally defensible and future-proof model. |

## Decision

Adopt **Option C**: Implement a multi-layered property identity architecture:
1. **Canonical Cadastral Anchor (`cadastral_parcels`):**
   - Primary Key: Official SG26 code (`VARCHAR(26)`), formatted as `PROVINCE(1) + SG_OFFICE(3) + MINOR_CODE(4) + ERF_NUMBER(8) + PORTION(5) + SUB_PORTION(5)`.
   - Verified by regex check: `^[A-Z][0-9]{3}[0-9]{4}[0-9]{8}[0-9]{5}[0-9]{5}$`.
   - Stores authoritative boundary polygon (`geometry(MultiPolygon, 4326)`), official erf number, allotment area name, and Deeds Office registration date.
2. **Development Site Entity (`development_sites`):**
   - Represents an assembled project site created by a tenant.
   - Contains a join table `development_site_parcels` linking 1 to N `cadastral_parcels`.
   - Computes consolidated spatial union via `ST_Union(geometry)` for site-wide bulk calculations.
3. **Proposed Subdivision Portions (`proposed_subdivisions`):**
   - Represents provisional, unapproved land parcels drawn or simulated by a user.
   - FK column `parent_parcel_sg26` references the legal cadastral parcel.
   - Status: `PROPOSED_SIMULATION` (clearly disclaimed as unapproved by the Surveyor-General).
4. **Historical Lineage Directed Acyclic Graph (`cadastral_lineage_edges`):**
   - Models subdivisions (`1 parent → N children`) and consolidations (`N parents → 1 child`).
   - Fields: `parent_sg26`, `child_sg26`, `transaction_type` (`SUBDIVISION`, `CONSOLIDATION`), `proclamation_date`.

## Invariants / security implications

- **SG26 Length & Invariant:** All SG26 identifiers must strictly contain exactly 26 alphanumeric characters. Truncated or padded strings must be rejected at API boundaries.
- **Tenant Isolation on Sites:** `development_sites` and `proposed_subdivisions` are strictly scoped to `tenant_id`. Cadastral parcels (`cadastral_parcels`) are public reference data shared across tenants.

## Rollout and rollback

- **Rollout:** Deploy DDL additions in `src/db/schema.ts` (Drizzle) and `postgres-planning-schema.sql` during Wave 3 (`ENAB-020`).
- **Rollback:** Schema changes are non-destructive additions; rollback drops new tables without altering existing tables.

## Verification

- Automated tests in `capewise-quality.regression.test.ts` validate SG26 parsing, regex validation, and multi-parcel union math.
- Lineage traversal test verifies query of parent erf history for a known Cape Town consolidated erf.

## Consequences and follow-up

- **Positive:** Unrivaled spatial fidelity, legal accuracy, and foundation for advanced site assembly tools.
- **Follow-up:** Implement `ENAB-020` graph store and update `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md`.
