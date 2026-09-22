<!--
  FILE: docs/product/open-questions.md
  PURPOSE: Durable registry of open product, data, and architectural questions requiring resolution.
  Last verified: 2026-09-22
-->

# CapeWise Open Questions Registry

> **Maintained registry of unresolved product, data, legal, and architectural questions.**  
> Governed by stable identifiers `OQ-XXX`. Decisions are append-only.

---

## Active Open Questions

| ID | Title | Domain | Impact | Status | Owner Role |
|----|-------|--------|--------|--------|------------|
| `OQ-001` | Sectional Title Unit Breakdown Sourcing | Cadastre | `CW-PAR-001` | `OPEN` | Principal Data Architect |
| `OQ-002` | Deeds Office Feed Licensing Model | Valuation | `CW-VAL-005` | `OPEN` | Product Lead & Legal |
| `OQ-003` | Server-Side Static Map Rendering Engine | Export | `CW-PAR-004` | `RESOLVED` | Lead Fullstack Architect |
| `OQ-004` | Multi-Parcel Site Consolidation Legal Disclaimers | Planning | `CW-PLN-005` | `OPEN` | Urban Planning Lead |
| `OQ-005` | Gemini Model Deprecation & Flash Migration | AI & Copilot | `CW-AIX-001` | `RESOLVED` | AI Systems Engineer |
| `OQ-006` | Open PR backlog merge gate (33 PRs UNSTABLE) | Platform | `CW-PLT-001` | `OPEN` | Product and Architecture |
| `OQ-007` | Compare tenant scoping for saved weights | Decision | `CW-DEC-003` | `OPEN` | Product and Architecture |

---

## Detailed Question Records

### `OQ-001`: Sectional Title Scheme Child Unit Disambiguation
- **Question**: When a user searches for an apartment in a sectional title scheme (e.g. "Flat 4, The Palms, Sea Point"), should the system resolve the parent scheme Erf, or can we ingest individual sectional scheme section numbers and participation quotas?
- **Why It Matters**: Sectional title apartments account for >45% of residential transactions in the Cape Town Atlantic Seaboard and City Bowl. Currently, search resolves the parent cadastre polygon, which represents the entire building rather than the specific unit.
- **Features Affected**: `CW-PAR-001`, `CW-PAR-002`, `CW-VAL-001`.
- **Decision Owner**: Principal Data Architect.
- **Required Evidence**: Evaluation of CoCT Open Data sectional scheme parcel tables vs. Surveyor-General Sectional Plan indexing.
- **Blocking Status**: Non-blocking for landed erven; blocking for dedicated apartment valuation workflows.
- **Target Resolution**: Q4 2026 data pipeline sprint.

### `OQ-002`: Deeds Office Commercial Ingestion & POPIA Compliance
- **Question**: What is the legally compliant path under the Protection of Personal Information Act (POPIA) for displaying historical property transfers in South Africa?
- **Why It Matters**: Transfer date and price are public records under the Deeds Registries Act, but natural person owner names, ID numbers, and mortgage bond providers carry strict privacy protections.
- **Features Affected**: `CW-VAL-005`, `CW-PAR-002`.
- **Decision Owner**: Product Lead & Legal Counsel.
- **Required Evidence**: Written opinion on POPIA Section 18 public record exemptions vs. commercial data display guidelines.
- **Current Mitigation**: Strict PII scrubbing via `PropertyTab.tsx` and `geminiService.scrubParcelData` masks all private individual identities while retaining statutory Erf numbers and transfer amounts.
- **Status**: `OPEN` (Mitigation active; permanent policy under legal review).

### `OQ-003`: Server-Side Static Map Thumbnail Architecture
- **Question**: Should server-side map thumbnails for PDF reports be rendered using a lightweight headless Chromium instance (Puppeteer/Playwright) on Azure App Service, or generated via a static raster tile stitcher?
- **Why It Matters**: Headless browser rendering requires 150MB+ container RAM, while static MapLibre raster stitchers require complex tile coordinates math.
- **Features Affected**: `CW-PAR-004`.
- **Decision Owner**: Lead Fullstack Architect.
- **Resolution**: **RESOLVED** on 2026-09-20. Adopted direct MapLibre canvas snapshot with fallback to `/api/streetview/static` and cached Azure Blob imagery, avoiding heavy headless browser overhead on the API tier.

### `OQ-004`: Multi-Parcel Consolidation Statutory Approval Disclaimers
- **Question**: When the Site Assembly Studio simulates the consolidation of multiple erven, what statutory disclaimers are legally mandated regarding municipal departures, servitudes, and council approval?
- **Why It Matters**: Combining two SR1 erven does not automatically grant the sum of their bulk rights without formal Section 35(2) consolidation approval from the City of Cape Town.
- **Features Affected**: `CW-PLN-005`, `CW-DEC-001`.
- **Decision Owner**: Urban Planning Lead.
- **Required Evidence**: CoCT Planning By-Law (2015) Section 35 guidelines on cadastral consolidation.
- **Status**: `OPEN` (Draft statutory disclaimer prepared; pending final urban planner sign-off).

### `OQ-005`: Canonical Gemini SDK and Model Versioning
- **Question**: What is the canonical SDK and model tier for server-side AI execution on CapeWise?
- **Why It Matters**: Deprecated `@google/generative-ai` SDK and legacy model strings create cold-start latency and documentation drift.
- **Features Affected**: `CW-AIX-001`, `CW-AIX-002`, `CW-AIX-003`.
- **Decision Owner**: AI Systems Engineer.
- **Resolution**: **RESOLVED** on 2026-09-04 (see `GEMINI.md`). Canonical server SDK is `@google/genai` with `gemini-3-flash-preview` for DAG query parsing and `gemini-2.5-flash` for viewport-grounded spatial analysis. Direct API keys are strictly confined to `server.ts` proxy endpoints.

### `OQ-006`: Open PR backlog merge gate
- **Question**: 33 open PRs (81–113) are MERGEABLE but UNSTABLE/BEHIND on base `master`; `gh pr checks` returns 403 for this token. Can any be rebased/merged safely?
- **Why It Matters**: User authorized "rebase and merge clean". Merging UNSTABLE would violate trunk CI gates (Gitleaks/ESLint/tsc/Actions).
- **Features Affected**: Platform trunk integrity.
- **Decision Owner**: Product and Architecture.
- **Required Evidence**: CI re-run with privileged token; per-PR diff review (many are duplicate bot audit docs).
- **Status**: `OPEN` (2026-09-22 ruling: MERGE NONE; `git fetch origin --prune` done; local `main` 34 behind / `master` 63 behind, fast-forward blocked by linked-worktree checkout; no destructive actions taken).

### `OQ-007`: Compare weight persistence tenant scope
- **Question**: Should scenario weights persist per session only, or per tenant/project in Firestore?
- **Why It Matters**: `CW-DEC-003` MVP keeps weights in component state (session). Persisting to Firestore requires tenant-isolation audit.
- **Features Affected**: `CW-DEC-003`.
- **Decision Owner**: Product and Architecture.
- **Required Evidence**: Tenant-isolation check on `CompareContext` + `useProjects` scope.
- **Status**: `OPEN` (non-blocking; MVP ships session-only + CSV export).
