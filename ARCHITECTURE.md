<!--
FILE: ARCHITECTURE.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# CapeWise System Architecture

> **Edition:** 0.2, 2026-10-08. Architecture below is the **reported October 2026 baseline**, not a current repository audit. Annotated diagrams deliberately separate documented components from proposed commercial additions.
>
> Related: [Design](DESIGN.md) · [Data](docs/DATA_MODEL.md) · [API](docs/API_CONTRACTS.md) · [Security](docs/SECURITY.md) · [Decisions](docs/decisions/ADR-000-template.md)

Repository verification: see [current audit](docs/audits/CURRENT_STATE_AUDIT.md), [claim matrix](docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md) and [risks](docs/audits/ARCHITECTURE_RISKS.md). The diagrams show component relationships and intended trust boundaries; they do not certify deployment or authorization coverage.

## 1. Purpose and scope

CapeWise is a Cape Town and Western Cape urban-property intelligence application. It combines interactive parcel mapping, municipal value and rates, zoning, comparables, spatial constraints, professional workflows and explainable evidence. System design must favor **tenant isolation, coordinate correctness, source provenance, recoverable operations and measured paid workflows** over new screen count.

## 2. Current-reported technology inventory

| Boundary | Reported stack | Evidence maturity |
|---|---|---|
| Web client | React 19, TypeScript ~5.8, Vite 8, Tailwind CSS 4; React Router, Zustand, Radix, Motion | Reported in 2026-10-05 project reference; verify lockfile and current code |
| WebGIS | MapLibre GL 6, `react-map-gl` 8, Turf 7, charts and `pdf-lib`; deck.gl 9 was historically reported | Inspected manifest/imports support MapLibre/react-map-gl; no deck.gl declaration or application import found (2026-10-09). Historical deck.gl claim is superseded. |
| API | Node 22+, Express 5, Firebase Admin, Google GenAI SDK, external data clients | Reported; exact route inventory and guards `RESEARCH_REQUIRED` |
| Identity / documents | Firebase Authentication, Firestore; Firebase emulator-led development | Reported; collections/rules `RESEARCH_REQUIRED` |
| Relational / analytics | PostgreSQL (`pg` + Drizzle), BigQuery client, Algolia | PostgreSQL migration **in progress**; system of record per entity unresolved |
| Storage | Private Azure Blob Storage | Reported; access policies/expiry and encryption configs require audit |
| Runtime | Firebase Hosting web SPA; Azure App Service Express API | Reported; deployments and versions must be checked |
| AI and tool surface | Deterministic spatial tools, Gemini fallback, MCP-facing capabilities | `CURRENT/PARTIAL`; governance and tenancy not assumed secure |
| Commercial services | Billing/subscriptions/entitlements | **MISSING/PROPOSED**, do not diagram as present |

**Explicitly superseded as the CURRENT CapeWise web implementation:** historical Next.js/Laravel, FastAPI/Ollama, Vite 6 and MapLibre 5 claims. Do not confuse the separate Kotlin/Compose mobile experiment with this web architecture.

## 3. System context (conceptual)

```mermaid
flowchart LR
  Visitor[Guest / property owner]
  Professional[Analyst / planner / developer]
  Admin[Tenant administrator]
  Client[CapeWise web application]
  City[City of Cape Town & Western Cape data]
  GIS[OSM / geospatial providers]
  Auth[Firebase identity services]
  AI[Gemini model service]
  Visitor --> Client
  Professional --> Client
  Admin --> Client
  Client --> City
  Client --> GIS
  Client --> Auth
  Client --> AI
```

Actual provider traffic can be brokered by the API rather than the browser; see trust boundaries below. Diagram expresses external context, **not direct browser authorization to data providers or AI**.

## 4. Container-level view (reported / proposed)

```mermaid
flowchart LR
  Browser[React SPA / WebGIS]
  Hosting[Firebase Hosting]
  API[Express API / Azure App Service]
  Identity[Firebase Authentication]
  Documents[(Firestore)]
  Relational[(PostgreSQL + Drizzle)]
  Blob[(Private Azure Blob)]
  Providers[Municipal / GIS / licensed providers]
  AI[Gemini / model provider]
  Commerce[Billing + Entitlements PROPOSED]

  Browser --> Hosting
  Browser -->|authenticated, scoped requests| API
  Browser -->|sign-in| Identity
  API -->|verify identity/claims| Identity
  API --> Documents
  API --> Relational
  API --> Blob
  API --> Providers
  API -->|server GenAI proxy| AI
  Browser -->|Firebase AI Logic client path| AI
  API -.-> Commerce
```

**Trust boundary rule:** any mutating, tenant-scoped, sensitive, billable or cost-bearing operation must be checked **at the server boundary**. Client-side visibility is never authority. Exact direct Firestore client read/write allowances remain `RESEARCH_REQUIRED` until security rules and data ownership are inspected.

## 5. Application responsibilities

| Module / domain | Responsibilities | Primary invariant |
|---|---|---|
| Identity & tenancy | Verify tokens, resolve tenant membership/role, audit privileged operations | Role cannot be self-asserted; cross-tenant reads forbidden |
| Parcel resolution | Resolve address/erf, fetch authoritative geometry, validate coordinates | No fabricated geometry or Null-Island fallback |
| Municipal valuation | Apply centralized valuation/rates rules with date, category and assumptions | No duplicate tariff constants in UI and exports |
| Zoning / planning | Version zoning source and DMS/MPBL rule set, calculate advisory scenarios | Official extracts/approvals are external authority |
| Spatial analysis | Buffer, overlay, intersect, measure, explain CRS and units | EPSG:4326 lon/lat interchange; explicit reprojection for metric operations |
| Market / comparables | Ingest and compare provenance-bearing sale evidence | No unlicensed or unverified source presented as official |
| Workspaces / collaboration | Projects, drawings, tasks, deals, watchlists | Tenant-scoped authorization and revision history |
| Reporting / evidence | Compile inputs, versions, limitations, hashes and exports | A report cannot imply verified provenance if sealing fails |
| Agent orchestration | Prefer deterministic evidence retrieval/calculation, bounded AI summarization | No private secrets or unsupported numerical claims in model output |
| Billing / metering | Proposed checkout, credits, entitlements, limits and cost ledger | Requires server-side authorization plus billing provider verification |

## 6. Geospatial architecture contracts

1. **Interchange CRS:** GeoJSON/API/database handoff uses WGS84/EPSG:4326 where that format is expected, with coordinate tuples `[longitude, latitude]` (not lat/lon).
2. **Rendering CRS:** MapLibre renders Web Mercator as needed; rendering does not authorize storing or assuming all geometries are metrically safe.
3. **Area/distance:** use an explicitly justified geodesic or projected metric computation, with reproducible units and projection metadata; never measure raw degrees as metres.
4. **Geometry validation:** coordinate bounds, geometry topology, CRS metadata, tenant access and Cape Town study-area checks precede spatial decisions.
5. **Null-Island:** reject 0,0 sentinel and invalid locations for CapeWise parcel/buffer/analysis results (AGENTS.md §3). Any separate global use case needs an explicitly approved contract; this document grants no exception.
6. **Source truth:** municipal/statutory claims include source version and effective/retrieved date, and expose missing or inconsistent data.
7. **Reprojection defect:** the October blueprint flags mirrored-longitude/CRS correctness as an unresolved trust blocker; verify and regression-test before monetising outputs.

## 7. Critical runtime workflows

### 7.1 Parcel lookup and analysis (reported design, endpoint names unknown)

```mermaid
sequenceDiagram
  participant U as User
  participant W as WebGIS client
  participant A as API / policy layer
  participant S as Parcel/municipal sources
  participant D as Data stores
  U->>W: Search address or erf
  W->>A: Resolve query + context
  A->>A: Verify permissions and input
  A->>S: Fetch parcel/related evidence
  S-->>A: Geometry and attributes / unavailable
  A->>A: CRS and provenance validation
  A->>D: Read/write cache or source metadata as permitted
  A-->>W: Typed parcel + evidence + warnings
  W-->>U: Map selection + source-aware summary
```

### 7.2 Paid report workflow (PROPOSED, not implemented)

```mermaid
sequenceDiagram
  participant U as Buyer
  participant A as API
  participant E as Entitlement/usage ledger
  participant P as Payment provider
  participant R as Report worker
  participant B as Private artifact store
  U->>A: Request report for selected parcel
  A->>A: Authenticate, authorize tenant and input
  A->>E: Reserve credit or quote
  opt Payment required
    A->>P: Create checkout intent
    P-->>A: Verified webhook/payment result
    A->>E: Grant purchased credit idempotently
  end
  A->>E: Atomically consume entitlement/usage
  A->>R: Queue generation with source snapshot
  R->>R: Validate sources, limitations and hash
  R->>B: Store report + manifest with scoped access
  R-->>A: Job status and artifact reference
  A-->>U: Authorized download/status
```

**No client-submitted 'paid=true' parameter is trusted.** A verified server-side payment and idempotent ledger are mandatory if this feature is adopted.

### 7.3 Spatial AI evidence loop (CURRENT/PARTIAL)

```
Question → intent/tenant validation → deterministic tools/verified sources → evidence manifest
        → optional bounded Gemini synthesis → verify numerical/source claims → result + caveats
```

Do not send confidential tenant records or secrets to a model by default; follow [SECURITY.md](docs/SECURITY.md). Tool identity/scope, budgets, prompt-injection controls, tracing and MCP contracts must be audited before external sales.

## 8. Data ownership and integrations

Firestore and PostgreSQL are both present by report, but PostgreSQL migration is **not complete**. Therefore no specific entity is declared to have a definitive persistence home here. Before changing schema or writing cross-store flows, create a table with:

`entity | current owner | candidate owner | read paths | write paths | migration state | backfill | rollback | last verified commit`.

Other stores (BigQuery, Algolia, Azure Blob) have specialized analytics/search/object roles, not unqualified ownership of canonical statutory facts. See [DATA_MODEL.md](docs/DATA_MODEL.md).

## 9. Deployment and resilience (reported, verify actual IaC)

- Firebase Hosting serves SPA assets; client config is public and contains **no server secrets**.
- Azure App Service hosts Express production API; server-held credentials reside in a managed secret mechanism, never committed or shipped to the client.
- Azure Blob artifacts are private; provide time-limited, authorized access and prevent public container exposure.
- CI should gate lint, strict TypeScript, tests, build, secret scan and relevant security checks. Deployment requires smoke tests, logs/alert review and a rollback plan.
- Prefer Firebase emulators for local development where supported; isolate emulator, staging and production projects.
- Backup/restore evidence, SLO targets, disaster-recovery RPO/RTO and provider-specific failover are **RESEARCH_REQUIRED**, not promised.

## 10. Quality attributes and architecture fitness functions

| Attribute | Fitness test (target) |
|---|---|
| Isolation | Cross-tenant negative API tests across every sensitive route and private artifact URL |
| Data integrity | Official/source values and effective dates survive map → analysis → report round-trip |
| Spatial integrity | Golden coordinate / reprojection fixtures including Cape Town longitudes, latitudes, polygons and area |
| Security | Deny unauthenticated mutations, privileged actions and cost-bearing requests; entitlement check at API |
| Usability | No map overlay collision or canvas height collapse in key viewport/browser matrix |
| Reliability | Provider failure returns typed insufficient-data/stale state, not guessed number |
| Auditability | Paid report manifest stores version, source snapshot, computation version and independently checked hash |
| Cost control | Requests have tenant-scoped budget, rate limit, usage entry and trace ID |
| Evolvability | Domain modules can change without duplicating valuation, zoning, CRS or role rules in UI |

Numerical latency/error-rate SLAs are not defined; establish production baselines before writing performance promises.

## 11. Decisions needing ADRs

- **ADR candidate:** Firebase + Express trust/authorization ownership, including Firestore client rules.
- **ADR candidate:** Firestore vs PostgreSQL system-of-record transition and consistency strategy.
- **ADR candidate:** Central metric-spatial calculations and coordinate/CRS conventions.
- **ADR candidate:** Report snapshot/version/hash format and revocation policy.
- **ADR candidate:** Payment provider, entitlements store, webhook idempotency, quotas and credits.
- **ADR candidate:** GIS data licenses, source caches, refresh rules and attribution.

Architecture decisions are tradeoffs, not tool popularity contests; record alternatives and consequences with the [ADR template](docs/decisions/ADR-000-template.md).

## 12. Open verification checklist

- [ ] Inspect present `package.json` and lockfile against the table in §2.
- [ ] Map SPA routes and registered API handlers, identify unprotected endpoints.
- [ ] Inspect Firestore Security Rules and Firebase custom claims issuer.
- [ ] Confirm actual Postgres migrations, Drizzle models, geospatial extensions and ownership.
- [ ] Confirm how municipal service responses, cache and licensing metadata are stored.
- [ ] Verify whether API secrets are exclusively server-side and blob containers are private.
- [ ] Reproduce/fix CRS projection and Null-Island errors with regression fixtures.
- [ ] Confirm report code's hashing, versioning, replayability and download authorization.
- [ ] Inspect CI, Firebase Hosting config, Azure deployment and restoration plan.

## 13. Expanded implementation contracts (v0.2)

- [Requirements and quality attributes](docs/REQUIREMENTS.md)
- [Application flow state machines](docs/APP_FLOWS.md)
- [GIS source and coordinate governance](docs/GIS_DATA_GOVERNANCE.md)
- [Dossier provenance and artifact verification](docs/REPORTING_AND_PROVENANCE.md)
- [Billing, entitlements and metering](docs/COMMERCIAL_MODEL.md) **PROPOSED**
- [Deployment/release model](docs/DEPLOYMENT.md) and [Observability](docs/OBSERVABILITY.md)
- [ADR candidate decisions](docs/decisions/README.md) and [Repository audit](docs/REPOSITORY_AUDIT.md)
