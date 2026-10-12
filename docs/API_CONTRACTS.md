<!--
FILE: docs/API_CONTRACTS.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# API and Integration Contracts

**Status:** Contract patterns and inventory template. **Exact paths, methods, response shapes and auth status have not been inspected**, so examples below are conceptual and should not be copied into a generated OpenAPI schema as facts.

## API governance

- Current documented backend: Express 5 on Azure App Service with Firebase identity verification and municipal, GIS, data and AI integrations.
- Every mutating, tenant-scoped, sensitive, report-download, AI/MCP and cost-bearing endpoint requires a server-side policy decision.
- Tenant context comes from verified membership and authorized request scope, never an unvalidated header alone.
- Use stable, explicit versions on public/paid integrations; document deprecations before breakage.
- Return errors with safe machine codes, correlation IDs and an explicit unavailable/stale distinction. Never leak third-party tokens or internal stack traces.

## Common conceptual request lifecycle

```text
Request
 → Validate shape/rate limit
 → Authenticate session/service identity
 → Resolve authorized tenant + role
 → Check feature entitlement and cost budget
 → Validate parcel/CRS/provider data
 → Execute deterministic operation
 → Record usage/audit/source metadata
 → Redact and return typed response
```

## API inventory to generate from routes

| Operation | Real route | Method | Authentication | Tenant scope | Entitlement | Rate limit | Status |
|---|---|---|---|---|---|---|---|
| Parcel lookup | `RESEARCH_REQUIRED` | TBD | TBD | TBD | TBD | TBD | Reported CURRENT |
| Municipal valuation/rates | `RESEARCH_REQUIRED` | TBD | TBD | TBD | TBD | TBD | Reported CURRENT/PARTIAL |
| Zoning/capacity analysis | `RESEARCH_REQUIRED` | TBD | TBD | TBD | TBD | TBD | Reported PARTIAL |
| Artifact create/download | `RESEARCH_REQUIRED` | TBD | TBD | TBD | TBD | TBD | Reported PARTIAL |
| AI spatial analysis | `RESEARCH_REQUIRED` | TBD | TBD | TBD | TBD | TBD | Reported CURRENT/PARTIAL |
| Billing and credit ledger | `NOT IMPLEMENTED BY ASSUMPTION` | TBD | Required | Required | Required | Required | PROPOSED |
| Enterprise REST/MCP access | `RESEARCH_REQUIRED` | TBD | Required target | Required target | Required target | Required target | PARTIAL/PROPOSED |

## Standard response-envelope recommendation (PROPOSED)

```json
{
  "data": { "operationResult": "..." },
  "meta": {
    "requestId": "example-request-id",
    "sourceIds": [],
    "sourceRetrievedAt": null,
    "sourceEffectiveAt": null,
    "evidenceTier": "unverified",
    "warnings": ["Example only; schema is not verified"]
  }
}
```

Use actual existing response contracts where established; do not introduce breaking envelopes just for consistency.

## Integration rules

- **CoCT/municipal:** record service/version/query/source metadata, handle no-match and conflicting values, respect attribution/licensing.
- **Search:** tenant-aware queries/indexes where private data is included; sanitize input.
- **AI:** server-scoped tools, budget-limited execution, cite source IDs, label unsupported questions; never use language-model prose as the source of official numbers.
- **Private artifacts:** short-lived signed access only after authorization; revoke or expire on role/tenant change where feasible.
- **Webhooks (PROPOSED):** authenticated signatures, replay tolerance, monotonic idempotent processing, audit ledger and retry/dead-letter policy.
- **MCP:** provide explicit tool permissions, per-tenant usage and cost limits; do not commercialize the surface before this is proven.

## API completion checklist

- [ ] Generate endpoint manifest directly from actual Express route registrations; compare against documented 99 endpoints from October snapshot (counts may have changed).
- [ ] For each route: capture access policy, request/response schema, errors, licensing, quota, owner and tests.
- [ ] Add OpenAPI 3.1 or generated contract tests only after schema verification.
- [ ] Add negative auth/tenancy tests and at least one success and provider-failure example per public operation.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
