<!--
FILE: docs/API_CONTRACTS.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-27 (PermitWise parcel-fact resolution and evidence-provenance contracts re-verified against source and executed handler tests; the remaining contracts keep their dated status and were not re-checked)
CHANGE NOTES: 2026-10-14: AUDIT-2026-10 added the "Route access reality" section (registered gates, public endpoints, permitwise exposure, billing stub, proxy allowlist posture) after the first source-backed route inventory pass. 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
  - 2026-10-28: Documented the local PBI-028 provenance correction and remaining parking-contract divergence.
  - 2026-10-15: PBI-036 handover adds scoped auth/error contract, local-test boundary and remaining acceptance limits.
  - 2026-10-27: added "PermitWise parcel-fact resolution and evidence provenance", which supersedes two sentences of the 2026-10-15 opportunity section rather than rewriting them: the route now resolves parcel facts from the injected store, and `evidenceStatus` is tiered. Records the zoning fail-closed change on all three statutory routes and states that a synthetic fixture is badged `DEMO_FIXTURE_CADASTRE`, never authoritative.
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

## PermitWise authentication continuation — 2026-10-15

Current source at `9056e5c` plus the PBI-036 handover changes supersedes the historical PermitWise row below. The departure POST mounts the existing `requireAuth` with an opt-in structured error contract. Missing/malformed/rejected credentials return HTTP 401 with `code: UNAUTHENTICATED`; credentials with unavailable provider dependencies return HTTP 500 with `code: AUTH_PROVIDER_UNAVAILABLE`. Direct handler calls also fail closed. Verified middleware principals come from `req.auth.decodedToken.uid` and are reused without a second verification; absent/empty/non-string verifier uids are rejected. Existing shared-guard callers retain their default error bodies.

### Opportunity evaluation scenario — 2026-10-15

`POST /api/permitwise/parcels/:sg26/opportunity-eval` requires `requireAuth()` and the planning rate limiter. The route requires caller-supplied finite positive `siteAreaSqm` and a zoning code with a complete exact entry in `DMS_2015_RULES_MATRIX`; it does not infer parcel attributes from SG26. Response data carries `evidenceStatus: USER_SUPPLIED_UNVERIFIED` and limitations. It is an indicative scenario, not a municipal zoning certificate or planning advice. Storeys are estimated from height. Missing existing GFA assumes vacant land; missing slope, infrastructure, synergy, parking zone and transit distance use the plan’s explicit scoring defaults, also listed in the response limitations. Parking bay counts and relief factors stay unavailable because MPBL item 137 / DMS Table 13 uses land-use-specific values and requires a verified PT-area designation; see the [City planning by-law page](https://www.capetown.gov.za/work-and-business/planning-portal/regulations-and-legislations/planning-by-law). A caller-reported blocker yields `POTENTIAL_BLOCKER_REQUIRES_REVIEW`; it is not a verified statutory determination.

### PermitWise parcel-fact resolution and evidence provenance — 2026-10-27

This subsection supersedes two sentences above: "it does not infer parcel attributes from SG26" and the blanket `evidenceStatus: USER_SUPPLIED_UNVERIFIED`. The 2026-10-15 text is retained as the dated record of what the routes did then. Source evidence: `server.ts` mounts, `src/services/permitwise/OpportunityScoringService.ts`, `src/services/permitwise/PermitFeasibilityService.ts`, `src/services/permitwise/DepartureDeltaService.ts`, `src/services/permitwise/FeasibilityDossierService.ts`, `src/source_connectors/cctOpenDataClient.ts`.

**Dual-mode resolution is now actually reachable over HTTP.** The `opportunity-eval` mount passes `parcelsStore` and `parcelsStoreProvenance`, matching its two sibling mounts. Before this change the mount omitted the store, so the store-resolution branch was unreachable in production while remaining green in unit tests that inject the store themselves. Omitted `siteAreaSqm`/`baseZoningCode` are now resolved from the injected store by SG26 or erf match; if nothing resolves, the route returns HTTP 400 with `code: MISSING_PARCEL_FACTS`.

**`evidenceStatus` is now tiered, and an undeclared store cannot claim authority.**

| Tier | Condition | Meaning |
|---|---|---|
| `AUTHORITATIVE_CADASTRE` | Only when the mounted store explicitly declares it via `parcelsStoreProvenance` | Reserved for a real municipal cadastre feed. Nothing currently mounted qualifies. |
| `DEMO_FIXTURE_CADASTRE` | Default for any injected store, including one that declares nothing | `CADASTRE_PARCELS_STORE` is a self-declared synthetic fixture (`cctOpenDataClient.ts`: "deterministic synthetic DEMO fixtures … Never present as municipal production"). Scores are computed; the provenance is badged DEMO. |
| `USER_SUPPLIED_UNVERIFIED` | Caller supplied the facts | Unverified scenario input. |

`dimensionProvenance` gained the matching `DEMO_FIXTURE` value, so a demo-backed dimension is never labelled `AUTHORITATIVE`. Scores are numerically identical across the two store-backed tiers — only the claim about provenance changed.

**Blocker verdicts follow the same rule.** `AUTHORITATIVE_FATAL_BLOCKER` (surfaced as `STATUTORILY_BLOCKED`) requires `SERVER_VERIFIED_SPATIAL`. A fatal blocker detected from store-backed synthetic facts yields `DEMO_FIXTURE_SPATIAL` → `PROVISIONAL_SCENARIO_CAP` / `POTENTIAL_BLOCKER_REQUIRES_REVIEW`. The `<= 25` score cap is retained in every capped case.

**Absent zoning now fails closed on all three statutory routes.** `GET /api/permitwise/parcels/:sg26/zoning-feasibility` and `POST /api/permitwise/parcels/:sg26/departure-eval` previously defaulted an omitted zoning code to `SR1`; both now return HTTP 400 `MISSING_PARCEL_FACTS`. An empty or whitespace-only value is no longer treated as supplied, so it cannot bypass the store lookup. `departure-eval` additionally returns HTTP 400 `INVALID_SCENARIO_INPUT` for a zone the DMS schedule does not carry, because such a code was previously scored against the matrix's synthetic fallback envelope (25 m height, 75 % coverage). The dossier route records `ZONING_UNAVAILABLE` with no rights list and no statutory envelope rather than sealing an invented zone onto a cryptographically sealed artifact.

**Verification boundary.** These contracts are source- and handler-tested (`npm run test:quality` 114/114, `node scripts/qa/verify-permitwise-mount-parity.mjs`). Mounted HTTP behavior for `opportunity-eval`, deployed behavior, and tenant isolation are NOT proven here. The statutory identity of `R1`/`R2` with `SR1`/`SR2`, and the missing `GB5`/`MU3` entries, are reserved to gates G-0.1…G-0.5 recorded against PBI-038 in [docs/planning/15-NEXT-WORK-QUEUE.md](planning/15-NEXT-WORK-QUEUE.md) (the plan artifact itself, `PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE`, is not present on trunk at this revision); such codes currently fail closed rather than being aliased. Weighting and verdict-location decisions remain proposed in [docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md](decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) and [docs/decisions/ADR-0017-permitwise-modular-architecture.md](decisions/ADR-0017-permitwise-modular-architecture.md), both still `Proposed (Gate 2 Pending)` — applying a proposed ADR's weights is not ratification of it.
**Local recovery qualification (2026-10-28, reconciled with the mount wiring above):** When a parcel store is injected it can resolve demonstration records, but those and caller labels do not establish authoritative evidence. Stored scenario flags take precedence over conflicting caller flags, and matching requires an exact identifier. A malformed `spatialContext` (non-object) is rejected with HTTP 400 `INVALID_SCENARIO_INPUT`. The earlier sentence here read "the mounted route does not inject a parcel store" — that described `fcdb8a2` and is superseded by this subsection, which injects the store and badges it. **Open divergence, still unfixed:** when a caller supplies `proposedLandUseClass`, the service can return parking quotas without verified PT-area evidence; the null-only sentence in the 2026-10-15 text describes the intended boundary, not that branch of the implementation. Do not treat those quotas as verified or this feature as accepted.

**Caller labels and synthetic store facts cannot assert authority (2026-10-28 refinement).** The tier above is derived from the injected store declaration, never from the request body: a caller-supplied `evidenceProvenance` field is not read by the route and grants nothing. Where a store record and caller-supplied `spatialContext` disagree, stored constraint flags take precedence, and parcel matching is by exact identifier only — a partial erf-number match does not resolve facts. A malformed `spatialContext` (non-object) is rejected with HTTP 400 `INVALID_SCENARIO_INPUT`. **Open divergence:** when a caller supplies `proposedLandUseClass`, the service can still return parking quotas without verified PT-area evidence; the null-only sentence earlier in this document describes the intended boundary, not that branch of the implementation. Do not treat those quotas as verified or this feature as accepted.

GET feasibility preserves anonymous tiering and removes prefix admission: a token without a verifier falls back to guest; failed verification or an invalid verified uid returns 401. Guest top-level `primaryUses` remains capped at three, with empty top-level additional/consent arrays. Its nested `baseZone` still contains the full schedules; this task does not certify commercial data minimization or an entitlement paywall.

The [approved plan §8](plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md#8-resume-ledger--2026-10-15) records executed local middleware/handler HTTP and quality tests, the initial inherited landing TypeScript failure and final passing retry, and the local/deployed acceptance boundary. No hosted API/Firebase, tenant-isolation, statutory or browser acceptance is claimed. The earlier “startup window” statement below is historical and unproven: synchronous early Admin initialization precedes route registration/listening.

### PermitWise dossier seal registration — 2026-10-25 (PBI-032)

`POST /api/permitwise/parcels/:sg26/dossier` requires `requireAuth({ structuredErrors: true })` and the planning rate limiter. It registers a client-computed `FeasibilityDossierPayload` in the cryptographic seal ledger (`ReportSealEngine` canonical JSON SHA-256 → `ReportSealStore` `/report_seals`) so the existing public `GET /api/reports/verify/:sealId` resolves the issued `CW-` short code. The server validates and maps only impersonal canonical fields (erf, suburb, valuation, promulgated monthly rates, zoning code, `[lng, lat]` coordinates, generatedAt, tenantId); it never re-derives rates (the client dossier assembler owns the math) and never places owner or purchaser identity inside the sealed payload (POPIA separable identity). Structured failures: `INVALID_DOSSIER`, `SG26_MISMATCH` (payload parcel must equal the route SG26), `INVALID_COORDINATES`, `NULL_ISLAND` (400s); `SEAL_STORE_UNAVAILABLE` returns 503 fail-closed when the ledger is unreachable — a successful 200 always means the seal is durably registered. Success response: `{ status: 'sealed', sealId, shortCode, verificationPath, dossierProfile }`. Behavior tests: `scripts/pbi032.routes.test.ts`.

## Route access reality — AUDIT-2026-10 (2026-10-14, rev `5eab8fc`, E1 static inspection)

The inventory above stays the template; this section records what the **checked-out `server.ts` actually registers** today. Static source facts — deployed behavior NOT RUN. Risks cross-referenced in [`audits/ARCHITECTURE_RISKS.md`](audits/ARCHITECTURE_RISKS.md).

| Route(s) | Registered middleware/gate (server.ts) | Reality |
|---|---|---|
| `GET /api/permitwise/parcels/:sg26/zoning-feasibility` (:7010), `POST .../departure-eval` (:7021) | `planningLimiter` only | **Unauthenticated statutory-verdict surface**; no frontend caller; departure handler never invokes declared token deps (R-SEC-09); feasibility guest path has a `mock-`/`test-` fail-open window before `adminApp` init |
| `POST /api/gemini` (:1411) | `geminiLimiter` | Mixed per action: `parseQuery` public; `chat`/`insights`/`areaSummary` verify ID token (:1430–1440, :1534–1543) |
| `/api/agent/run` :5165, `/api/agent/stream` :5251, `/api/spatial-analyze` :1934, `/api/gisAgent` :5029 | `requireAuth()` | Auth-gated at source (session-binding caveats: R-SEC-06) |
| `/api/mcp/sse` :5470, `/api/mcp/messages` :5514 | `mcpLimiter` only | Key/ownership posture tracked under R-SEC-06; not certifying |
| `/api/reports/verify/:sealId` :6888, `/api/planning/dossier/verify/:sha256` :6961 | public | Intended public verification endpoints (seals are the authorization) |
| `/api/billing/*` | auth+roles | `create-customer-portal` is a **hardcoded 503 stub** (:3766–3775 `PORTAL_NOT_CONFIGURED`); checkout/webhook/subscription live |
| `/api/admin/bootstrap` | `adminBootstrapLimiter` + `requireAuth()` + `adminRequireRole(['super_admin','tenant_admin'])` + role allowlist; `ADMIN_BOOTSTRAP_SECRET` still required | ID-token-gated (VQ-002); tenant admins may bootstrap, but only a super_admin may grant `super_admin` |
| `/api/proxy` `allowedDomains` :702–720 | 17 hosts, suffix match | 2 tool-declared hosts missing; 8 allowlist hosts undeclared (R-OPS-02) |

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
