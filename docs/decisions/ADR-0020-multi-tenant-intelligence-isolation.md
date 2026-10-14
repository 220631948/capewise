<!--
FILE: docs/decisions/ADR-0020-multi-tenant-intelligence-isolation.md
PURPOSE: Candidate ADR defining tenant intelligence isolation and public data cache reuse.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Candidate Architecture Decision Record)
-->

# ADR-0020: Multi-Tenant Intelligence Isolation vs Public Spatial Cache Reuse

- **Status:** Proposed (Gate 2 Pending)
- **Decision date:** 2026-10-14
- **Owners:** Security Lead, Staff Architect
- **Related issues/specs:** `ADR-001`, `SECURITY.md`, `tenancy-and-authorization.md`
- **Evidence:** `server.ts` (middleware lines 6600-6670), `firestore.rules`, Seed Brief 28

## Context

PermitWise operates as a multi-tenant SaaS serving competing property developers, town planners, real estate investment trusts (REITs), and commercial conveyancers. These customers frequently analyze identical high-value acquisition targets in Cape Town (e.g. key development parcels in the CBD, Woodstock, or Century City).

This dynamic creates a critical architectural tension between:
1. **Public Reference Cache Reuse:** Cadastral boundaries, DMS 2015 zoning rights, environmental floodlines, and infrastructure capacity are public statutory data. Re-querying or re-computing them on every request would cause massive database strain, high infrastructure costs, and sluggish map response times.
2. **Proprietary Intelligence Isolation:** The fact that *Firm A* is running a feasibility study on *Erf 1029*, their specific proposed land use scenarios (e.g. 8-storey mixed-use vs 4-storey residential), custom deal underwriting parameters, financial yields, and private notes are highly confidential trade secrets. Any data leakage between tenants would cause catastrophic commercial harm and violate POPIA (Protection of Personal Information Act).

Confirmed Decision #8 mandates: **"Tenancy and intelligence-sharing ADR pending: investigate isolation, cache reuse, privacy, licensing, customer data ownership and information leakage."**

## Decision drivers

1. **Absolute Trade Secret Confidentiality:** A competitor must never discover which parcels another firm is evaluating, what yield they projected, or what departure risks were identified.
2. **Performance & Query Deduplication:** Public cadastral polygons and baseline statutory zoning determinations should be cached globally across the platform.
3. **POPIA & Customer Data Ownership:** Customers own their feasibility briefs, development assembly scenarios, and generated reports.
4. **Side-Channel Leak Prevention:** Query timing attacks, global aggregate counters, or search autocomplete must never reveal proprietary customer interest.

## Considered options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A: Total Multi-Tenant Silo (Zero Shared Caches)** | Absolute theoretical isolation; every tenant has completely isolated database tables or schemas. | Massive database bloat; millions of duplicate cadastral polygons; extremely expensive ETL synchronization; slow map loading. | REJECTED: Unviable infrastructure cost and poor performance. |
| **B: Shared Assessment Cache (Deduplicated Results)** | If Firm A and Firm B assess Erf 1029 with the same parameters, return the cached calculation. | Catastrophic side-channel leak: Firm B can see Firm A's exact timestamp, parameter choice, or derive their confidential intentions. | REJECTED: Severe security and commercial confidentiality breach. |
| **C: Two-Tier Data Architecture: Global Public Spatial Cache + Strictly Sequestered Tenant Workspaces (Recommended)** | Optimal performance and caching on public statutory data; mathematically impossible for customer scenarios, queries, or reports to leak. | Requires strict discipline in ORM filters and Firestore rule pathing. | **PROPOSED**: Clean separation of public reference layers from private intelligence. |

## Decision

Adopt **Option C**: Implement a strict two-tier data isolation model:

### Tier 1: Global Public Reference Layer (Shared, Read-Only Cache)
- Contains official municipal datasets: `cadastral_parcels`, `zoning_layers`, `environmental_overlays`, `heritage_inventories`, `dms_by_law_rules`.
- Completely decoupled from tenant identities.
- Cached in memory (Redis / in-process LRU) and PostGIS with spatial GIST indexes.
- Accessible by all authenticated tenants and anonymous public map explorers.
- Contains zero user-generated content, zero queries, zero lead signals.

### Tier 2: Tenant-Isolated Intelligence Layer (Strictly Sequestered)
- Contains private customer entities: `permit_feasibility_assessments`, `development_sites`, `proposed_subdivisions`, `deal_notes`, `dossier_exports`.
- Every row in PostgreSQL contains a mandatory non-nullable `tenant_id: UUID` column.
- Row-Level Security (RLS) in PostgreSQL and Firestore Security Rules enforce tenant isolation:
  ```sql
  -- Mandatory PostgreSQL RLS Policy on PermitWise entities
  ALTER TABLE permit_feasibility_assessments ENABLE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation_policy ON permit_feasibility_assessments
    FOR ALL
    USING (tenant_id = current_setting('app.current_tenant_id')::uuid);
  ```
- Server-side Express middleware (`TenantAuthGuard` in `server.ts`) extracts `tenant_id` from cryptographically signed session tokens and injects it into database connection context. Direct client writes to `tenant_id` are strictly forbidden.

### Leakage Defense & Timing Protections
- **No Global History:** The platform never displays "Recently assessed by other users" or parcel popularity metrics.
- **Cache Isolation:** Only raw statutory intersections are cached in Tier 1; synthesized assessment dossiers are stored strictly within Tier 2 and are never shared.

## Invariants / security implications

- **Cross-Tenant Access: HTTP 404:** Attempting to read an assessment belonging to another tenant must return `HTTP 404 Not Found` (never `403 Forbidden`) to prevent erf enumeration attacks.
- **Audit Logging:** Access to feasibility assessments is logged in an immutable tenant audit log with user ID, timestamp, and IP address.

## Rollout and rollback

- **Rollout:** Apply PostgreSQL RLS policies during Wave 3 database migration. Enforce via Express test harness.
- **Rollback:** Disable RLS policies via standard migration script if connection-pooling session leaks occur.

## Verification

- Automated adversarial test in `capewise-quality.regression.test.ts` attempts to read Tenant A's assessment using Tenant B's JWT token, asserting exact `404` rejection.
- Database query inspection validates that all PermitWise repository functions include explicit `WHERE tenant_id = :tenantId`.

## Consequences and follow-up

- **Positive:** Enterprise-grade security posture satisfying corporate legal compliance and POPIA data protection.
- **Follow-up:** Codify RLS policies in `src/db/postgres-planning-schema.sql` and `docs/SECURITY.md`.
