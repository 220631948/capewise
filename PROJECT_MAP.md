<!--
FILE: PROJECT_MAP.md
PURPOSE: Visual navigation atlas and fast-onboarding compass for humans and AI agents.
LAST-VERIFIED: 2026-10-28 (29 canonical owners across 15 domains codified; FEAT-SOL-001 mapped; R199 commercial wedge aligned with delivered PBI-032 Phase 2)
AUTHORITY: High (Navigational Router & Visual Atlas; holds zero independent authoritative state; defers to docs/DOCUMENTATION_MAP.md)
CHANGE NOTES:
  - 2026-10-28: Updated feature domain atlas to 29 canonical feature owners across 15 domains (incorporating FEAT-SOL-001 Solar & Storage); added complete 29-owner tabular specification crosswalk; updated R199 commercial wedge to reflect PBI-032 Phase 2 vector PDF export and dual-profile selector; aligned quality gate suite to 128 tests.
  - 2026-10-26: corrected count claims (57 CW definitions, 27 CAP rows, 28 FEAT spec files, 30 portfolio entries); the "62 capabilities" figure is retained only as the §9 accounting basis in 13-TRACEABILITY-MATRIX.md §10. Un-ignored in .gitignore.
-->

# CapeWise Project Map & Visual Navigation Atlas

Welcome to **CapeWise**, a geospatial property intelligence and urban development platform purpose-built for **Cape Town and the Western Cape, South Africa**.

> [!IMPORTANT]
> **Canonical Ownership Rule:** This document is a visual navigation compass and fast-onboarding guide. It holds **zero independent authoritative state**. 
> - For document concern arbitration, consult [`docs/DOCUMENTATION_MAP.md`](docs/DOCUMENTATION_MAP.md).
> - For universal operating rules and safety gates, consult [`AGENTS.md`](AGENTS.md).
> - For product planning, waves, and backlogs, consult [`docs/planning/00-PLANNING-INDEX.md`](docs/planning/00-PLANNING-INDEX.md).

---

## 1. High-Speed Repository Navigation Matrix

| What you are looking for | Canonical Owner | Key Artifacts & Pointers |
|---|---|---|
| **System Architecture & Boundaries** | [`ARCHITECTURE.md`](ARCHITECTURE.md) | Express monolith in `server.ts`, MapLibre GL JS, Firestore, PostGIS target |
| **Universal Agent Governance & Gates** | [`AGENTS.md`](AGENTS.md) | ARIS v6.1, PRAR-X loop, 4-gate verification (`tsc`, `eslint`, `test:quality`, `security:gate`) |
| **Documentation Concern Router** | [`docs/DOCUMENTATION_MAP.md`](docs/DOCUMENTATION_MAP.md) | Concern-to-document authority mapping & reading order |
| **Product Feature Definitions** | [`docs/product/features/`](docs/product/features/) | 59 functional capability definitions (`CW-*`); 27 `CAP-*` rows in `02-CURRENT-CAPABILITY-MATRIX.md` |
| **Engineering Feature Specifications** | [`docs/features/`](docs/features/) | 29 Level A/B feature specification files (`FEAT-*`) across 15 domains |
| **TDD Implementation Plans** | [`docs/plans/`](docs/plans/) | Task-level TDD implementation plans (Red-Green-Refactor) |
| **Active Work Queue & PBIs** | [`docs/planning/15-NEXT-WORK-QUEUE.md`](docs/planning/15-NEXT-WORK-QUEUE.md) | Dispatch queue: `NOW READY`, `NEXT`, `RESEARCH FIRST`, `BLOCKED` |
| **Architecture Decision Records (ADRs)** | [`docs/decisions/`](docs/decisions/) | Accepted architectural choices (`ADR-001` through `ADR-0027`) |
| **Statutory Rates Math Contract** | [`docs/engineering/domains/municipal-valuation.md`](docs/engineering/domains/municipal-valuation.md) | City of Cape Town statutory rates (`coctFY2025()`) |
| **Spatial Projections & CRS Contract** | [`docs/engineering/domains/spatial-and-projections.md`](docs/engineering/domains/spatial-and-projections.md) | EPSG:4326 interchange, [lng, lat] coordinate ordering, EPSG:3857 display |
| **Outbound MCP Server** | [`src/mcp/capewiseMcpServer.ts`](src/mcp/capewiseMcpServer.ts) | 6 spatial intelligence tools for external AI agents |

---

## 2. Core System Architecture

CapeWise operates as a high-performance Express/Node.js monolith serving a React 19 / Vite WebGIS frontend and exposing standard Model Context Protocol (MCP) endpoints for external AI assistants.

```mermaid
flowchart TD
  subgraph Clients["Clients & Consumers"]
    WebClient["Vite Web Application - (React 19, MapLibre GL, Deck.gl)"]
    McpConsumers["External AI Agents - (Claude, Cursor, Antigravity)"]
    Concierge["Founder Concierge Interface - (Private Brief Delivery)"]
  end

  subgraph Monolith["CapeWise Express Monolith (server.ts)"]
    direction TB
    AuthMiddleware["Route Auth & RBAC Guards - (requireAuth, requireRole)"]
    McpServer["Outbound MCP Server - (src/mcp/capewiseMcpServer.ts)"]
    
    subgraph CoreEngines["Core Domain Services"]
      ZoningEngine["DMS 2015 Massing Engine - (ZoningEnvelopeMassingService.ts)"]
      RatesEngine["Statutory Rates Service - (SpatialComputationService.coctFY2025)"]
      PermitEngine["PermitWise Feasibility Engine - (PermitFeasibility & DepartureDelta)"]
      AssemblyEngine["Site Assembly Studio - (siteAssemblyService.ts)"]
      ReportEngine["Evidence Dossier Generator - (dossierPdfService.ts)"]
    end
  end

  subgraph DataLayer["Storage & Spatial Infrastructure"]
    Firestore[("Google Cloud Firestore - Users, Tenants, Report Seals, Deals")]
    PostGIS[("PostGIS 3.5 / Postgres 17 - Target Spatial Compute Engine")]
    OpenData["City of Cape Town Open Data - Cadastre, Zoning, Parcels (EPSG:4326)"]
    AzureBlob["Azure Blob Storage - Immutable Sealed PDF Artifacts"]
  end

  WebClient -->|HTTP / SSE| AuthMiddleware
  McpConsumers -->|JSON-RPC via SSE / Messages| McpServer
  Concierge -->|CLI / Admin Tools| ReportEngine

  AuthMiddleware --> CoreEngines
  McpServer --> CoreEngines

  CoreEngines --> Firestore
  CoreEngines --> PostGIS
  CoreEngines --> OpenData
  ReportEngine --> AzureBlob
```

---

## 3. Feature Domain Atlas (29 Canonical Feature Owners across 15 Domains)

[`docs/planning/13-TRACEABILITY-MATRIX.md §9`](docs/planning/13-TRACEABILITY-MATRIX.md) records the canonical mapping of all 86 registered capabilities (59 `CW-*` and 27 `CAP-*`) and 24 technical enablers (`ENAB-*`) into **29 feature owners across 15 domains**:

```mermaid
mindmap
  root((CapeWise Feature Portfolio))
    Commercial & Monetization
      FEAT-COMM-001["FEAT-COMM-001: Subscription Gateway"]
      FEAT-COMM-002["FEAT-COMM-002: Pay-Per-Export R199/R450 Wedge"]
      FEAT-COMM-003["FEAT-COMM-003: White-Label Corporate Reports"]
    Property Intelligence
      FEAT-PROP-001["FEAT-PROP-001: Sectional Title Disambiguation"]
      FEAT-PROP-002["FEAT-PROP-002: Deeds Transfers & Price Velocity"]
      FEAT-PROP-003["FEAT-PROP-003: POPIA Ownership Scrubbing"]
    Valuation & Rates
      FEAT-VAL-001["FEAT-VAL-001: Statutory Objection Pack"]
      FEAT-VAL-002["FEAT-VAL-002: AVM & Spatial Comparables"]
      FEAT-VAL-003["FEAT-VAL-003: Statutory Rates coctFY2025"]
    Town Planning & Zoning
      FEAT-PLAN-001["FEAT-PLAN-001: DMS 2015 3D Massing Extrusion"]
      FEAT-PLAN-002["FEAT-PLAN-002: Heritage Overlay HPOZ Screener"]
    Spatial Analysis & GIS
      FEAT-SPAT-001["FEAT-SPAT-001: Multi-Parcel Site Assembly"]
      FEAT-SPAT-002["FEAT-SPAT-002: Environmental Hazard Screener"]
    Reports & Evidence
      FEAT-REP-001["FEAT-REP-001: Due Diligence Dossier"]
      FEAT-REP-002["FEAT-REP-002: Cryptographic Report Sealing"]
    Collaboration & CRM
      FEAT-COLL-001["FEAT-COLL-001: Deals Pipeline CRM"]
      FEAT-COLL-002["FEAT-COLL-002: Deals Stage Validation (Historical)"]
    Developer Platform
      FEAT-DEV-001["FEAT-DEV-001: Outbound MCP Server"]
    Enterprise & Security
      FEAT-ENT-001["FEAT-ENT-001: Immutable Audit Logging"]
      FEAT-ADM-001["FEAT-ADM-001: RBAC & Route Auth Parity"]
      FEAT-ADM-002["FEAT-ADM-002: Multi-Seat Tenant Invites"]
    AI & Infrastructure
      FEAT-AI-001["FEAT-AI-001: Spatial Planner Agent SSE"]
      FEAT-DATA-001["FEAT-DATA-001: Offline Cadastre Pipeline"]
    PermitWise Feasibility
      FEAT-PERM-001["FEAT-PERM-001: Permit Feasibility Screener"]
      FEAT-PERM-002["FEAT-PERM-002: Departure Risk Engine"]
      FEAT-PERM-003["FEAT-PERM-003: Development Opportunity Matrix"]
      FEAT-PERM-004["FEAT-PERM-004: Immutable Feasibility Dossier"]
    Solar & Storage
      FEAT-SOL-001["FEAT-SOL-001: Solar & Storage Intelligence"]
    Future Research
      FEAT-RES-001["FEAT-RES-001: Satellite Change Detection"]
      FEAT-RES-002["FEAT-RES-002: Deeds E-Lodgement"]
      FEAT-RES-003["FEAT-RES-003: Synthetic Yield Underwriting"]
```

### 3.1 Complete 29-Owner Specification Crosswalk

| Canonical Feature ID | Product Domain | Specification Path | Mapped Capabilities | Primary PBIs | Verification State |
|---|---|---|---|---|---|
| `FEAT-ADM-001` | Administration | [`FEAT-ADM-001-route-authorization-parity.md`](docs/features/administration/FEAT-ADM-001-route-authorization-parity.md) | `CW-ENT-001`, `CW-EXP-001`, `CAP-016` | `PBI-001`, `PBI-002` | `VERIFIED_IMPLEMENTED` |
| `FEAT-ADM-002` | Administration | [`FEAT-ADM-002-tenant-invite-workflow.md`](docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md) | `CW-ENT-002`, `CAP-017` | `PBI-019` | `PLAN_DRAFT` |
| `FEAT-AI-001` | AI Agent | [`FEAT-AI-001-spatial-planner-agent.md`](docs/features/ai-agent/FEAT-AI-001-spatial-planner-agent.md) | `CW-AIX-001`..`004`, `CAP-013` | `PBI-023` | `PLAN_DRAFT` |
| `FEAT-COLL-001` | Collaboration | [`FEAT-COLL-001-deals-pipeline-crm.md`](docs/features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md) | `CW-COL-001`..`005`, `CAP-009` | `PBI-014`, `PBI-021`, `PBI-022` | `PLAN_BLOCKED` |
| `FEAT-COLL-002` | Collaboration | [`FEAT-COLL-002-deals-pipeline-stage-validation.md`](docs/features/collaboration/FEAT-COLL-002-deals-pipeline-stage-validation.md) | Stage validation brief | `PBI-014` | `SUPERSEDED` |
| `FEAT-COMM-001` | Commercial | [`FEAT-COMM-001-subscription-entitlement-gateway.md`](docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md) | `CAP-021`, `CAP-022` | `PBI-004`, `PBI-005` | `PLAN_DRAFT` |
| `FEAT-COMM-002` | Commercial | [`FEAT-COMM-002-pay-per-export-checkout.md`](docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) | `CAP-010`, `CAP-021` | `PBI-039`, `PBI-040` | `PLAN_VERIFIED` (Wedge Active) |
| `FEAT-COMM-003` | Commercial | [`FEAT-COMM-003-white-label-branded-reports.md`](docs/features/commercial/FEAT-COMM-003-white-label-branded-reports.md) | `CAP-010` styling | `PBI-017` | `PLAN_DRAFT` |
| `FEAT-DATA-001` | Data Platform | [`FEAT-DATA-001-offline-cadastre-vector-pipeline.md`](docs/features/data-platform/FEAT-DATA-001-offline-cadastre-vector-pipeline.md) | `CW-DAT-001`..`004`, `CAP-001`, `CAP-015` | `PBI-024` | `PLAN_DRAFT` |
| `FEAT-DEV-001` | Developer Platform | [`FEAT-DEV-001-outbound-mcp-server.md`](docs/features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md) | `CAP-014` | `PBI-012` | `VERIFIED_IMPLEMENTED` |
| `FEAT-ENT-001` | Enterprise | [`FEAT-ENT-001-immutable-audit-logging.md`](docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md) | `CW-ENT-003`..`005`, `CAP-018` | `PBI-018` | `VERIFIED_IMPLEMENTED` |
| `FEAT-PERM-001` | Permitting | [`FEAT-PERM-001-permit-feasibility-screener.md`](docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) | `CAP-026` | `PBI-026`, `PBI-036`..`038` | `VERIFIED_IMPLEMENTED` |
| `FEAT-PERM-002` | Permitting | [`FEAT-PERM-002-departure-risk-engine.md`](docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md) | `CAP-027` | `PBI-027`, `PBI-029` | `VERIFIED_IMPLEMENTED` |
| `FEAT-PERM-003` | Permitting | [`FEAT-PERM-003-development-opportunity-matrix.md`](docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) | `CW-DEC-001`, `CW-DEC-003` | `PBI-028`, `PBI-030`, `PBI-031` | `PLAN_DRAFT` |
| `FEAT-PERM-004` | Permitting | [`FEAT-PERM-004-immutable-feasibility-dossier.md`](docs/features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) | Dossier extensions | `PBI-032`, `PBI-033`, `PBI-035` | `VERIFIED_IMPLEMENTED` (Phase 2 Done) |
| `FEAT-PLAN-001` | Planning & Zoning | [`FEAT-PLAN-001-dms2015-3d-massing-extrusion.md`](docs/features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md) | `CW-PLN-001`..`003`, `CAP-005`, `CAP-006` | `PBI-008` | `VERIFIED_IMPLEMENTED` |
| `FEAT-PLAN-002` | Planning & Zoning | [`FEAT-PLAN-002-heritage-overlay-screener.md`](docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md) | `CW-PLN-004` | `PBI-013` | `PLAN_DRAFT` |
| `FEAT-PROP-001` | Property Intel | [`FEAT-PROP-001-sectional-title-disambiguation.md`](docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md) | `CW-PAR-001`..`003`, `CAP-002`, `CAP-003` | `PBI-015` | `PLAN_DRAFT` |
| `FEAT-PROP-002` | Property Intel | [`FEAT-PROP-002-deeds-transfer-pipeline.md`](docs/features/property-intelligence/FEAT-PROP-002-deeds-transfer-pipeline.md) | `CW-VAL-005`, `CAP-024` | `PBI-020` | `PLAN_DRAFT` |
| `FEAT-REP-001` | Reports & Evidence | [`FEAT-REP-001-due-diligence-dossier.md`](docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md) | `CW-PAR-004`, `CAP-010` | `PBI-007` | `VERIFIED_IMPLEMENTED` |
| `FEAT-REP-002` | Reports & Evidence | [`FEAT-REP-002-cryptographic-report-sealing.md`](docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md) | `CAP-023` | `PBI-006` | `VERIFIED_IMPLEMENTED` |
| `FEAT-RES-001` | Future Research | [`FEAT-RES-001-sub-meter-satellite-change-detection.md`](docs/features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md) | `CAP-012` | Research Spikes | `PLAN_BLOCKED` |
| `FEAT-RES-002` | Future Research | [`FEAT-RES-002-deeds-office-e-lodgement-integration.md`](docs/features/future-research/FEAT-RES-002-deeds-office-e-lodgement-integration.md) | E-Lodgement exploratory | Research Spikes | `PLAN_BLOCKED` |
| `FEAT-RES-003` | Future Research | [`FEAT-RES-003-synthetic-property-yield-underwriting.md`](docs/features/future-research/FEAT-RES-003-synthetic-property-yield-underwriting.md) | Automated valuation models | Research Spikes | `PLAN_BLOCKED` |
| `FEAT-SOL-001` | Solar & Storage | [`FEAT-SOL-001-solar-storage-intelligence.md`](docs/features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `CW-ENV-006` | `PBI-041`..`050` | `PLAN_BLOCKED` (Level C) |
| `FEAT-SPAT-001` | Spatial Analysis | [`FEAT-SPAT-001-site-assembly-studio.md`](docs/features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md) | `CW-PLN-005`, `CW-SPA-001`..`004`, `CAP-007` | `PBI-009` | `VERIFIED_IMPLEMENTED` |
| `FEAT-SPAT-002` | Spatial Analysis | [`FEAT-SPAT-002-environmental-hazard-screening.md`](docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md) | `CW-ENV-001`..`005` | `PBI-016` | `PLAN_DRAFT` |
| `FEAT-VAL-001` | Valuation | [`FEAT-VAL-001-statutory-rates-objection-pack.md`](docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md) | `CW-VAL-001`, `CW-VAL-003`, `CAP-004` | `PBI-003`, `PBI-010` | `VERIFIED_IMPLEMENTED` |
| `FEAT-VAL-002` | Valuation | [`FEAT-VAL-002-automated-valuation-cma.md`](docs/features/valuation/FEAT-VAL-002-automated-valuation-cma.md) | `CW-VAL-002`, `CW-VAL-004`, `CAP-008` | `PBI-011` | `PLAN_DRAFT` |

---

## 4. Commercial Wedge: Dual-Profile R199 / R450 Lifecycle & Trust Architecture

To achieve **Goal A** (First paying customer at approximately R199) without premature billing code, CapeWise executes an approved **Dual-Profile packaging and founder concierge lifecycle**:

1. **Profile A (R199 Factual Snapshot):** Single-erf due diligence brief for estate agents and property buyers. Purely factual compilation of verified SG26 cadastre, DMS 2015 base zoning rights, and valuation roll figures. Operates strictly under **Section 41 Planning Profession Act (Act 36 of 2002) safe harbor** with zero speculative departure assertions and zero planning interpretation.
2. **Profile B (R450 Feasibility & 3D Massing):** Land development assessment for architects and developers. Integrates Section 42 departure deltas, DMS 2015 3D envelope parameters, and MCDA opportunity scoring, backed by an institutional vector PDF and tamper-evident SHA-256 seal.
3. **High Court Rates Shock Judicial Notice:** Following the High Court judgment in *SAPOA v City of Cape Town* invalidating the City's banded property rates tariff, CapeWise renders a **Dual-Model Rates Display** showing both the promulgated statutory tariff (`coctFY2025()`) and the interim uniform rate (0.654% residential base), with prominent statutory litigation notice.
4. **Two-Stage Cryptographic Sealing & POPIA Isolation:** Data payload SHA-256 digest is embedded into the verification QR code URL (`/api/reports/verify/{sealId}`) for instant tamper detection, while the compiled vector PDF binary is registered in the server ledger. Personal owner names (`Jane Doe`) are strictly excluded from the canonical seal payload to guarantee POPIA Section 14/24 right-to-erasure compliance.
5. **Deterministic In-Process Geoprocessing:** Solar, slope, and flood overlays compute deterministically in-process using open vector layers, eliminating per-export cloud fees and satisfying standard attribution requirements.

```mermaid
sequenceDiagram
  autonumber
  actor Buyer as Prospective Buyer (Agent / Planner / Developer)
  participant Founder as CapeWise Founder (Concierge)
  participant Core as Verification Engine (server.ts)
  participant Pay as Payment Collection (Yoco Link / Instant EFT)

  Buyer->>Founder: 1. Submits parcel address/erf & research tier (R199 Factual or R450 Feasibility)
  Founder->>Core: 2. Pre-flight check: address-to-SG26 match, base zoning & data completeness
  alt Minimum Cadastre Evidence Unmet / Base Zoning Unresolved
    Founder-->>Buyer: 2a. Order declined / held with Redacted Gap Ledger (No charge / partial credit)
  else Cadastral Integrity Verified
    Founder->>Buyer: 3. Confirms eligibility, scope tier, exclusions & delivery deadline
    Buyer->>Pay: 4. Pays R199 or R450 via out-of-band payment link (Yoco / SnapScan / Instant EFT)
    Pay-->>Founder: 5. Confirms payment receipt (Zero billing code needed; avoids 503 unconfigured PSP)
    Founder->>Core: 6. Compiles verified brief (Cadastre, DMS 2015, Dual-Model Rates, Overlays)
    Founder->>Founder: 7. Human review: verifies 6-point checklist, SAPOA rates notice & disclaimers
    Founder->>Buyer: 8. Privately delivers PDF Dossier + Dual-Digest Seal + Accessible Text Summary
    Buyer-->>Founder: 9. Consultative feedback interview (turnaround, accuracy, repeat willingness)
  end
```

---

## 5. Planning Dependency DAG (4-Batch Delivery Strategy)

All 29 canonical feature specifications and TDD implementation plans are structured into four dependency-ordered execution batches:

```mermaid
flowchart TD
  subgraph Batch1["Batch 1: Commercial Wedge & Security Foundations (Wave 0.5 - 1)"]
    direction TB
    F_COMM2["FEAT-COMM-002: R199/R450 Wedge"]
    F_COMM1["FEAT-COMM-001: Billing Gateway"]
    F_COMM3["FEAT-COMM-003: White-Label"]
    F_REP1["FEAT-REP-001: Due Diligence Dossier"]
    F_REP2["FEAT-REP-002: Cryptographic Sealing"]
    F_ADM1["FEAT-ADM-001: Route Auth Parity"]
    F_ADM2["FEAT-ADM-002: Tenant Invites"]
    F_ENT1["FEAT-ENT-001: Immutable Audit Log"]
  end

  subgraph Batch2["Batch 2: Spatial, Valuation & Massing Engines (Wave 1 - 2)"]
    direction TB
    F_VAL1["FEAT-VAL-001: Objection Pack"]
    F_VAL2["FEAT-VAL-002: AVM Comps Finder"]
    F_PLAN1["FEAT-PLAN-001: 3D Massing Extrusion"]
    F_PLAN2["FEAT-PLAN-002: Heritage HPOZ Screener"]
    F_SPAT1["FEAT-SPAT-001: Site Assembly Studio"]
    F_SPAT2["FEAT-SPAT-002: Environmental Hazard"]
  end

  subgraph Batch3["Batch 3: PermitWise Feasibility & Platform (Wave 2 - 3)"]
    direction TB
    F_PERM1["FEAT-PERM-001: Permit Screener"]
    F_PERM2["FEAT-PERM-002: Departure Delta Engine"]
    F_PERM3["FEAT-PERM-003: Opportunity Matrix"]
    F_PERM4["FEAT-PERM-004: Feasibility Dossier (PBI-032)"]
    F_DATA1["FEAT-DATA-001: Offline Cadastre"]
    F_DEV1["FEAT-DEV-001: Outbound MCP Server"]
    F_AI1["FEAT-AI-001: Spatial Planner Agent"]
    F_COLL1["FEAT-COLL-001: Deals Pipeline CRM"]
    F_COLL2["FEAT-COLL-002: Stage Validation"]
  end

  subgraph Batch4["Batch 4: Property Data, Solar & Future Research (Wave 3 - 7)"]
    direction TB
    F_PROP1["FEAT-PROP-001: Sectional Title"]
    F_PROP2["FEAT-PROP-002: Deeds Pipeline"]
    F_SOL1["FEAT-SOL-001: Solar & Storage"]
    F_RES1["FEAT-RES-001: Satellite Detection"]
    F_RES2["FEAT-RES-002: Deeds E-Lodgement"]
    F_RES3["FEAT-RES-003: Synthetic Yield"]
  end

  Batch1 --> Batch2
  Batch2 --> Batch3
  Batch3 --> Batch4
```

---

## 6. Governance & Precedence Hierarchy

When working in CapeWise, agents and developers must adhere to the six-tier authority hierarchy defined in [`AGENTS.md`](AGENTS.md):

```mermaid
flowchart TD
  L1["Layer 1: Platform Safety & Non-Negotiable Tool Permissions"] --> L2["Layer 2: Root Repository Governance & Security Gates (AGENTS.md)"]
  L2 --> L3["Layer 3: Accepted Architecture Decision Records (docs/decisions/ADR-*)"]
  L3 --> L4["Layer 4: Canonical Feature Specifications (docs/features/FEAT-*)"]
  L4 --> L5["Layer 5: Scoped Directory Rules & Domain Contracts (docs/engineering/domains/)"]
  L5 --> L6["Layer 6: Tool-Specific Compressed Adapters (GEMINI.md, CLAUDE.md)"]
```

---

## 7. Quality Gates & Verification Commands

Before declaring any task complete, developers and AI agents must run and verify the following quality gates locally:

```bash
# 1. TypeScript Compilation (Zero Errors)
npx tsc --noEmit

# 2. ESLint Verification (Zero Errors)
npx eslint "src/" --quiet

# 3. Quality & Regression Test Suite (128+ Passing Runner Tests)
npm run test:quality

# 4. User-Facing Governance Leak Check (Zero Leaks)
node scripts/qa/verify-user-facing-governance-leaks.mjs --dir src/components/planning/permitwise/

# 5. Secrets Leak Detection Gate (Zero Detected Secrets)
bash scripts/quality/security-gate.sh

# 6. Documentation Relative Links Gate (Zero Gating Failures)
node scripts/qa/verify-doc-links.mjs

# 7. Production Client/Server Build (Vite + esbuild)
npm run build
```

For the active execution queue and immediate backlog items, navigate to [`docs/planning/15-NEXT-WORK-QUEUE.md`](docs/planning/15-NEXT-WORK-QUEUE.md).
