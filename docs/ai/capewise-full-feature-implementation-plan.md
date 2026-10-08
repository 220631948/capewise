<!--
FILE: docs/ai/capewise-full-feature-implementation-plan.md
PURPOSE: Evidence-grounded program and first-release implementation plan for CapeWise feature recovery and property due diligence.
LAST-VERIFIED: 2026-10-06
CHANGE NOTES: Planning gate only; application implementation and Git integration await user approval.
-->

# CapeWise Full-Feature Recovery and Implementation Plan

> **For agentic workers:** Use the installed subagent-driven-development workflow after this plan is approved. Give each implementer a bounded task brief, exact interfaces, one file owner, covering tests, and a report path. Review specification compliance and code quality after every capability commit. Durable task progress belongs under `docs/`, never a retired tool directory.

**Goal:** Recover useful existing work and deliver an evidence-backed parcel lookup → map/drawer → four-property comparison → due-diligence dossier workflow, followed by the planning, environmental, administration, AI/MCP, and 3D capability program.

**Architecture:** Extend the current React/Express/Firebase/Drizzle application and its existing GIS, provenance, overlay, agent, and PDF services. Correct source trust and authorization at their boundaries before expanding consumers. Use the same parcel evidence snapshot across lookup, selection, comparison, analysis, and export; keep missing authoritative inputs explicit.

**Tech stack:** Existing React 19, Vite 8, Tailwind v4, MapLibre/react-map-gl, Turf, Express 5, Firebase Auth/Firestore, Drizzle/PostgreSQL, pdf-lib, SunCalc, PMTiles, MCP SDK, and TypeScript. Exact declared dependencies and scripts are owned by `package.json`; no dependency was added during planning.

## Approval and confirmed intent

**FACT — user decisions in this session:** Property due diligence leads the first release. Use public or existing licensed sources and explicit unavailable states; no new subscriptions or infrastructure spend.

**PROPOSED CHANGE — approval scope:** Approve the phased architecture, recovery strategy, and first-release tasks below. Approval authorizes safe local implementation and capability commits, including the specifically identified local security fixes. Production deploys, credential rotation, data-transforming migrations, Git history rewrites, and new infrastructure remain separate consequential actions.

**Planning gate:** The user mission §40 explicitly requires stopping after the planning artifacts when an approval mechanism is available. This document and its four companion matrices — [git-recovery-report.md](git-recovery-report.md), [capewise-feature-matrix.md](capewise-feature-matrix.md), [spatial-compliance-matrix.md](spatial-compliance-matrix.md), [statutory-boundary-matrix.md](statutory-boundary-matrix.md) — are review artifacts. No application source, security rule, dependency, or existing user edit has been changed by this mission's planning pass. Recovery candidates have been inspected; none have been integrated.

Intent restatement for approval:

- Outcome: dependable property due diligence with preserved Git work and evidence that survives every consumer.
- Users: Cape Town property, development, planning, investment, and GIS practitioners.
- Why now: this checkout contains stale branch content, recoverable feature lanes, unsupported authority labels, and map interaction debt.
- Success: the critical workflow passes source-trust, geometry, tenant authorization, accessible browser, export, and regression gates.
- Constraints: existing architecture/design tokens, emulator-first testing, public/existing data, no invented statutory facts or new spend.
- Out of scope for the first release: production deployment, new paid feeds, infrastructure migration, legal certification, and automatic statutory approvals. Later capabilities remain in the program; their unavailable adapters are documented rather than presented as measured results.

## Global constraints

- Target repository only; preserve all existing user work and recoverability.
- Plan before changing application code; inspect source before asserting facts.
- EPSG:4326 WGS84 `[longitude, latitude]` for GeoJSON, storage, API interchange, and Turf inputs; reject invalid/nonfinite coordinates, out-of-range longitude/latitude, and Null Island analysis centers.
- MapLibre projects ordinary longitude/latitude GeoJSON internally. Do not preproject it into EPSG:3857 metres.
- Hartebeesthoek94 / Lo19 EPSG:2048 is an explicit transform boundary: westing Y, southing X, metres. No magnitude-based CRS guessing or location fallback.
- Validate, flag, and preserve authoritative cadastral geometry. No silent repair or invented SG identifier.
- Preserve multi-tenancy and roles `super_admin`, `tenant_admin`, `standard_user`; verified identity and server-owned tenant/budget decide authorization.
- Integer ZAR cents and `MAX_STEPS = 8` for agent execution. Reserve spending before an expensive handler.
- Firestore viewport writes debounce at least 2000ms. Drawing, pan, zoom, and sliders provide immediate feedback.
- Use existing `src/index.css` tokens: `primary-*`, sanctioned `surface-50`…`surface-900`, semantic status and focus-ring. No competing theme, icon family, or font system.
- npm and `package-lock.json` only. Do not restore retired tool directories or standalone controls superseded by the unified control stack.
- Evidence categories remain distinct: authoritative source, derived analysis, estimation, AI interpretation, user input, general knowledge, and mocked/demo data.
- CapeWise offers spatial due diligence and decision support; no municipal approval, certified survey, professional certification, or legal certificate is implied.
- Every created/edited source file carries a truthful `FILE:` header. Every capability ends with meaningful verification and a documentation/session-memory pass.
- Browser QA is required for user-facing acceptance. Passing TypeScript, source-text tests, or historic screenshots is insufficient.

## Current architecture and evidence

| Boundary | FACT and evidence | Consequence for implementation |
| --- | --- | --- |
| Client routes | Lazy MapPage, PlanningPage and ComparePage in `src/App.tsx:93`, `:105`, `:119`; protected compare route at `:269` | Reuse route/provider structure; add lazy routes only for actual workflows. |
| Map composition | `src/store/overlayRegistryStore.ts:164`; context delegates to it at `src/contexts/OverlayRegistryContext.tsx:42`; root Escape hook at `src/hooks/useWorkspaceEscape.ts:41` | Extend the store as canonical owner; do not introduce another independent overlay coordinator. |
| Layout | `src/components/layout/WorkspacePanelLayout.tsx` hosts resizable desktop panels and a narrow/mobile sheet; MapPage has local drawer state at `:829` | Migrate duplicated visibility to one owner without discarding existing tri-panel and responsive work. |
| Parcel lookup | `src/source_connectors/cctOpenDataClient.ts:720`; synthetic search added by `src/hooks/useErfSearch.ts:393` | Normalize evidence and unavailable states before expanding consumers. |
| Comparison | `src/contexts/CompareContext.tsx:67` caps four; ComparePage scores snapshots at `:86`; LiveCompareColumn fetches independently at `:73` | One evidence snapshot must feed columns, ranking, map highlights, and export. |
| Dossiers | Client `dossierModel.ts`, `pdfGenerator.ts`, `PropertyPDFReport.tsx`; server generation at `server.ts:6137`, verification at `:6349` | Preserve existing renderers; unify input/evidence semantics and clarify integrity verification. |
| Planning/environment | Existing `src/services/planning/*`, STAC provider, OSM transport, heritage and massing services | Requested filenames are capability boundaries, not justification for duplicate engines. |
| AI/MCP | Agent loop at `src/agent-core/loop.ts:113`, MCP implementation at `src/mcp/capewiseMcpServer.ts:107`, server transports at `server.ts:4828`/`:4872` | Add preflight spending/egress and actor-bound transports around existing services. |
| Persistence | Firestore rules plus Admin/Drizzle operations; `SQL_*` pool in `src/db/index.ts` | Enforce authorization even when Admin/SQL bypass client rules; no schema migration assumed. |
| Runtime | `package.json:6` defines actual scripts; `firebase.json` configures emulators; client emulator opt-in at `src/lib/firebase.ts:160` | Confirm browser and Admin emulator targets before mutation tests; port listeners alone are not proof. |

**FACT — root-document inventory, 2026-10-06:** README.md, ARCHITECTURE.md, CHANGELOG.md exist. ROADMAP.md, DECISIONS.md, TECH_DEBT.md, RISK_REGISTER.md, PROJECT_STATUS.md were absent. Relevant existing homes include `docs/product/implementation-roadmap.md`, `docs/decisions/ADR/`, `docs/architecture/technical-debt-audit.md`, and `docs/testing/`. Synchronize those where appropriate; do not create empty duplicate root documents.
**Correction (later on 2026-10-06, IA migration):** `ARCHITECTURE.md` is no longer at the repo root — it now
lives at `docs/architecture/ARCHITECTURE.md`. Same for `PROJECT_CONTEXT.md` → `docs/product/` and
`FRONTEND_APPLICATION_INTELLIGENCE.md` → `docs/engineering/`. `README.md`, `CHANGELOG.md`, `SECURITY.md`,
`HANDOVER.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` do remain at root. The inventory above records the state
before that migration.

**FACT — governance drift:** `AGENTS.md` §3's instruction to reproject incoming MapLibre GeoJSON conflicts with this user's explicit mission. The user's current instruction governs. `docs/engineering/domains/git-and-ci.md` still names nonexistent test scripts, while the script checker scans only six adapters/handbooks (`scripts/qa/verify-documented-scripts.mjs:61`). Both need a narrow canonical/adapters correction during implementation, with the required governance diff review.

## Known, unknown, and confidence ledger

| Item | Classification | Confidence / validation path |
| --- | --- | --- |
| Current dirty files, HEAD, cached-trunk divergence | Known; verified command results | HIGH CONFIDENCE; recorded in recovery report and local backup manifest. |
| Synthetic parcel/SG/valuation labels and weak geometry validation | Known; source and pure counterexamples | HIGH CONFIDENCE; preserve failing regressions before changing the smallest layer. |
| Lo19 axis/sign defect | Known; source extraction and independent local PROJ comparison | HIGH CONFIDENCE on defect; survey accuracy remains unverified. |
| Existing public connectors | Known implementation; runtime availability unverified | MEDIUM CONFIDENCE; request/status/metadata probes with bounded budgets and no live writes. |
| A fully authoritative municipal parcel/zoning/valuation join | Unknown | BLOCKED where source identity, date, matching key, coverage, or license cannot be established. |
| Current complete statutory consolidation, zone exceptions, title restrictions | Unverified | REQUIRES EXTERNAL AUTHORITY; obtain gazetted text/current municipal extract and professional review before numeric legal rules. |
| SANS 1878 conformance | Unverified; full applicable edition not obtained | BLOCKED; metadata fields do not establish compliance. |
| AVM accuracy, flood return-period model, sampled NDVI | Estimated/mocked paths exist; measured capability unverified | LOW CONFIDENCE until actual inputs, calculations, validation, and coverage exist. |
| Browser correctness of current map/layout | Unverified this session | BLOCKED by browser tool header-policy failure; historical QA is contextual evidence only. |
| Exploitability of source authorization gaps in live deployment | Inference, untested | Test against controlled emulators/injected identities; do not claim a live exploit. |
| Existing credentials/feed entitlements | Unknown | Verify configuration/entitlement without printing keys or private data; missing access remains unavailable. |

## Git recovery findings and strategy

Read [git-recovery-report.md](git-recovery-report.md) for the complete recent commit inventory and semantic decisions.

**FACT:** Start HEAD `f16c8e0df871dc8b0ffbc6c112a3a78c2ce8405f`, branch `fix/qa-p2-sheet-default-closed`. `git rev-parse --abbrev-ref origin/HEAD` resolved to `origin/master`; cached graph divergence was seven ahead, twenty-seven behind. Five current-only commits have trunk patch equivalents. No fetch occurred, so remote freshness is unverified.

**FACT:** Existing modifications: `docs/testing/app-map-qa-report.md`, `index.html`, `scripts/qa/run-lighthouse-dual-benchmark.mjs`, `src/components/map/LayerPanel.tsx`, `src/pages/app/MapPage.tsx`; new untracked scripts `verify-lazy-regressions.mjs` and `verify-truncation-and-zoom.mjs`. All seven were copied and hashed with a binary tracked diff in ignored recovery storage. They are not part of the mission's authorship.

**PROPOSED CHANGE — integration order:**

1. Preserve immutable references for starting HEAD, cached trunk, and relevant unreachable recovery tips; archive working files and untracked scripts. Verify backup hashes before integration.
2. Refresh remote refs only after preservation, resolve trunk dynamically again, and compare the new target against the audit snapshot.
3. Use a dedicated `feat/*` recovery branch/worktree within repository scope. Do not rewrite the original dirty branch or restore whole files over user edits.
4. Review merged trunk security/a11y work first (`a6a909c19f73`, `17dee8fc41c4`, `df82eec9d385`, `b6818549c848`). Prefer adopting the current trunk baseline plus reviewed user patches over replaying equivalent commits.
5. Port missing behaviors from unmerged lanes one capability at a time. `ff75892210be` addresses saved layers beyond five. Compare its twelve-layer cap against actual query/render limits and preserve the dirty MapPage changes.
6. Inspect shared auth-guard and network-walkshed/departure work as reusable candidates. Closed unmerged PR #263 does not imply user approval or deliberate rejection.
7. Exclude obsolete governance, generated artifacts, unrelated dependency updates, and controls intentionally consolidated into `UnifiedMapControlStack.tsx`. Record the reason for every actual recovery/rejection.
8. Run capability gates before commits and complete release gates after final integration. No force push, destructive reset/clean, or deletion of recovery refs.

## Approaches considered

| Approach | Benefits | Cost / risk | Decision |
| --- | --- | --- | --- |
| Recover and correct vertical workflows in dependency order | Preserves useful work; proves end-to-end value; catches false source claims before exports | Requires selective integration and behavior tests | **Recommended.** |
| Implement every requested filename first, then integrate | Easy feature-list visibility | Duplicates existing engines, delays trust/security fixes, encourages dormant shells | Rejected as first-release strategy. |
| Replay full historical feature branches | Fast recovery of many paths | Duplicate fixes, stale controls/governance, contradictory source assumptions, broad conflicts | Rejected; selectively recover reviewed behavior. |

## Dependency graph and implementation order

```mermaid
flowchart TD
  R[Recovery baseline and preserved user work] --> S[Verified actor and tenant boundaries]
  R --> E[Parcel identity and field provenance]
  E --> G[Explicit CRS and strict geometry]
  S --> P[Authorized parcel evidence snapshots]
  G --> P
  P --> U[Search map drawer and overlay ownership]
  U --> C[Four-property comparison]
  C --> D[Evidence-backed dossier and export]
  P --> PL[Planning and heritage workflows]
  P --> ENV[STAC flood transit and AVM adapters]
  S --> AI[Agent budget egress and MCP sessions]
  PL --> M[Estimated massing and shadows]
  ENV --> D
  AI --> D
  S --> A[Workspace administration]
  D --> Q[Browser security performance release gates]
  M --> Q
  A --> Q
```

The first releasable slice comprises Tasks 0–7 and release verification. Tasks 8–12 deliver the remaining requested program independently. Source-unavailable adapters can be accepted as adapters only when wired into a clear unavailable UI and documented in the [feature matrix](capewise-feature-matrix.md); their data-dependent capability remains blocked.

## Ownership and file boundaries

| Capability | Primary owner | Exclusive write boundaries |
| --- | --- | --- |
| Git integration / baseline | Repository integration owner (root) | Git refs/index, recovery records, integration ledger; no other agent stages/merges. |
| Identity/security | Security owner | Auth guard, relevant server route patches, Firestore/Storage rules, scoped DB authorization. |
| CRS/topology/cadastral identity | Geospatial owner | Connector transforms, shared validation and SG identifier handling. |
| Parcel snapshots/compare/PDF | Property workflow owner | Source adapter DTO, compare store/columns, dossier services and consumer wiring. |
| Map overlays/responsiveness | Map/UI owner | Overlay store/context bridge, map zones/layout/control stack, visibility migration. |
| Planning/heritage | Planning workflow owner | Reviewed rule contracts, wizard/screener, evidence-backed heritage. |
| Environment/transit/AVM | Spatial backend owner | Service adapters/provider outputs and bounded processing. |
| AI/MCP | AI/agent-core owner | Pure governor/loop, injected egress, MCP tools/session binding. |
| Administration | Enterprise workflow owner | Workspace/seat/branding/settings/audit API and admin UI. |
| Verification | QA owner | Pure/integration/emulator/Playwright tests and evidence reports. |
| Documentation | Docs-writer | FILE headers and affected canonical docs only; root records session memory. |

`server.ts`, `MapPage.tsx`, `src/types/evidence.ts`, and the rule files require serialized edits. No two implementers edit them concurrently. Reviewer agents receive task diff, contract, and executed test evidence; they do not redefine the architecture.

## Shared data contracts

**PROPOSED CHANGE:** Extend the existing provenance contracts in `src/types/evidence.ts` and `src/types/domain.ts`. The following are boundary DTOs, not a second evidence database or a mandate to rewrite existing evidence collections.

```ts
type EvidenceClass =
  | 'AUTHORITATIVE' | 'DERIVED' | 'ESTIMATED' | 'AI_INTERPRETATION'
  | 'USER_INPUT' | 'GENERAL_KNOWLEDGE' | 'UNVERIFIED' | 'MOCKED';

type DecisionConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'BLOCKED';

interface SourceMetadata {
  sourceId: string;
  custodian: string | null;
  sourceUri: string | null;
  sourceRecordId: string | null;
  sourceVersion: string | null;
  captureDate: string | null;
  publicationDate: string | null;
  retrievedAt: string;
  spatialAccuracy: string | null;
  scale: string | null;
  sourceCrs: string;
  datum: string | null;
  axisOrder: string;
  units: string;
  coordinateEpoch: string | null;
  lineage: string[];
  processingHistory: string[];
  updateFrequency: string | null;
  license: string | null;
  attribution: string;
  authorityLevel: string;
  confidence: DecisionConfidence;
  metadataComplianceStatus: 'NOT_ASSESSED' | 'PARTIAL' | 'ASSESSED';
}

type EvidenceField<T> =
  | { availability: 'available'; value: T; classification: EvidenceClass;
      provenance: SourceMetadata; evidenceIds: string[]; method: string | null }
  | { availability: 'unavailable'; value: null; reason: string;
      checkedAt: string; sourceId: string | null;
      retryStatus: 'not_retryable' | 'retry_available' | 'retry_after';
      retryAfter: string | null; fallback: string | null };

interface ParcelEvidenceSnapshot {
  schemaVersion: '1.0';
  snapshotId: string;
  parcelId: string; // internal/source parcel identity, not an invented SG26
  tenantId: string;
  capturedAt: string;
  identity: {
    sg26: EvidenceField<string>;
    erf: EvidenceField<string>;
    portion: EvidenceField<string>;
    allotment: EvidenceField<string>;
    municipality: EvidenceField<string>;
    diagramReference: EvidenceField<string>;
  };
  geometry: EvidenceField<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  zoning: EvidenceField<string>;
  extentSqm: EvidenceField<number>;
  municipalValuationZar: EvidenceField<number>;
  valuationRoll: EvidenceField<string>;
}
```

The authenticated server supplies `tenantId`; client-supplied tenancy never grants access. Field identity/source retrieval does not imply a current zoning right or survey certification. Unknown metadata is null, not a fabricated date, scale, confidence percentage, or license. `metadataComplianceStatus='ASSESSED'` requires a named assessment/version record and does not automatically mean SANS compliant.

**API behavior:** Continue existing route contracts where compatible. Use `{code, message, traceId}` for structured failures. Unresolved authoritative source data is a domain unavailable result, not a synthetic success. Private requests return 401 without a valid identity and 403 for insufficient authorization. Cross-tenant resource lookup uses the established non-disclosure policy consistently; tests accept only the documented 403/404 denial, never data. Preserve `{fallback:true}` for unconfigured AI where the current contract requires it, with an explicitly labeled no-authority local result.

**Schema/data changes:** Prefer additive DTOs and runtime validation. No database migration or recasting of existing synthetic IDs is authorized here. Existing cached/stored synthetic records need classification/quarantine and a separate reviewed migration if persisted data must change. Firestore rules and Admin/SQL contracts must agree before new writes. New server-directory files require adding `server/**/*` to `tsconfig.json` include; it currently includes `server.ts` but not that tree.

## First-release tasks

### Task 0: Establish the integration baseline

**Files:** Recovery report, feature matrix, durable capability ledger; existing user files stay preserved. Git owner only.

**Interfaces:** Consumes audited HEAD/trunk/working-file hashes. Produces the approved integration base and a per-capability commit ledger.

- [ ] Verify the seven file hashes against the preserved copies; record any new user edits as a separate newer snapshot.
- [ ] Preserve starting HEAD/trunk/recovery tips with uniquely named local refs before refreshing remote refs.
- [ ] Compare current remote changes with the cached audit and choose the clean recovery base; document the exact decision.
- [ ] Apply user work selectively with three-way review; verify control offsets, closed narrow sheet, and both new QA scripts are retained.
- [ ] Reconcile equivalent commits instead of replaying duplicates. Record selected/rejected hunks by source commit and behavior.
- [ ] Run the existing gates on the resulting baseline under Node 22 before claiming recovery is accepted.

Acceptance: original work remains recoverable, no unexplained loss, no unresolved conflict markers, no retired controls or unrelated dependency churn, and every integrated behavior has a source/review/test record.

### Task 1: Recover and enforce identity/tenant authorization

**Files:** Inspect recovery `7df74ec189d6:src/server/authGuard.ts` and its follow-up tests; selectively restore `src/server/authGuard.ts`, `scripts/auth-guard.test.ts`; modify relevant `server.ts` routes, `src/backend/searchApi.ts`, `src/db/operations.ts`, `firestore.rules`, `storage.rules`, and matching client callers.

**Interfaces:** Retain recovered `AuthGuardDeps {verifyToken, resolveIdentity}`, `RequesterIdentity`, `AuthedRequest`, `extractBearerToken`, `createRequireAuth`, `createRequireRole` as the shared boundary if review confirms compatibility. Add typed tenant/owner resource arguments to DB calls; do not authorize from emails, request body, or query filters.

- [ ] Preserve failing behavior tests for anonymous private search, token failure, self-created privileged profile, mismatched tenant, note read/delete ownership, production seed-if-empty, and workspace enumeration.
- [ ] Verify each fails for the intended reason using injected identity dependencies and isolated rule emulators; never use production Admin credentials.
- [ ] Recover/reconcile `a6a909c19f73` and `17dee8fc41c4` with the current route/rule contracts. A copied guard that is never mounted does not satisfy the task.
- [ ] Separate public municipal lookup from private tenant imports in search; public evidence never exposes tenant notes/workspaces.
- [ ] Deny client assignment/change of privileged role, owner, and tenant. Server-managed invitations and memberships use the existing claims/profile precedence and audited privileged path.
- [ ] Restrict seed bootstrap to an explicit development-emulator path. Credential literals are removed from shipped behavior; any real credential rotation requires a separately reviewed action.
- [ ] Rerun covering tests, `npx tsc --noEmit`, relevant ESLint, and rule authorization matrices; document route-by-route decisions.

Acceptance: standard users cannot become admins or access another tenant; tenant admins remain confined; super-admin scope comes from verified authority; Admin/SQL paths enforce ownership themselves. Source-substring tests are supplementary evidence only.

### Task 2: Correct parcel identity, missing data, and field provenance

**Files:** Modify `src/types/domain.ts`, `src/types/evidence.ts`, `src/source_connectors/cctOpenDataClient.ts`, `src/utils/capeTownMunicipalSearch.ts`, `src/hooks/useErfSearch.ts`, `src/components/search/OmniSearchPalette.tsx`, `src/components/property/PropertyOverviewCard.tsx`. Create `src/components/search/SG26Autocomplete.tsx` as a reusable controlled input using the corrected search adapter; no second search engine.

**Interfaces:** Consumes verified actor and source-native records. Produces `ParcelEvidenceSnapshot` and source-issued identifiers with explicit unavailable fields. Preserves existing `ErfRecord` consumers through a named compatibility mapper carrying availability/classification.

Representative behavioral test contract:

```ts
import assert from 'node:assert/strict';
// `lookup` is the adapter's injected-provider public API in the task brief.
const result = await lookup({ erf: '1029', allotment: 'Sea Point' });
assert.equal(result.identity.sg26.availability, 'unavailable');
assert.equal(result.identity.sg26.value, null);
assert.equal(result.municipalValuationZar.availability, 'unavailable');
assert.equal(result.zoning.availability, 'unavailable');
assert.equal(result.geometry.availability, 'unavailable');
```

The test provider returns an empty/partial source record; it never generates a parcel to satisfy the assertions. The executable task brief defines the exact adapter signature before dispatch; this program document does not prescribe an unverified upstream API signature.

- [ ] Test empty, timeout, ambiguous same-erf/different-allotment, missing SG, zero/NaN valuation, stale cache, and demo records before changes.
- [ ] Remove synthetic official records from normal search/lookup. Keep explicit demo paths only where callers cannot export or treat them as official.
- [ ] Preserve source SG strings exactly, including leading zeros. Replace fallback SG creation with unavailable state; store erf/portion/allotment independently.
- [ ] Remove absent zoning/valuation/geometry defaults and equal fetchedAt/verifiedAt assertions. Normalize `marketValuation` versus `valuationZar` deliberately, preserving valuation category and roll date.
- [ ] Make unsupported/ambiguous results explainable and retryable only where the actual failure permits retry.
- [ ] Replace regression expectations that endorse invented SG26/official fixture values with authenticity/missingness contracts; retain meaningful existing tests.
- [ ] Verify consumer field round trips and no synthetic official facts in lookup, badges, map selection, or export eligibility.

Acceptance: no identifier, value, legal zone, boundary, publication date, or official source is invented to populate an ordinary diligence result.

### Task 3: Establish explicit CRS and topology boundaries

**Files:** Modify connector transform path, `src/types/spatial.ts`, `src/services/SpatialComputationService.ts`, `src/services/spatial-validation.service.ts`, `src/services/spatialAnalysisBus.ts`; create `src/services/coordinateTransformService.ts`, `src/hooks/useLoCoords.ts`, `server/middleware/geometrySanitizer.ts`; wire actual analysis/write routes. Modify `tsconfig.json` include for server files.

**Interfaces:** `useLoCoords` wraps a pure transformation service and cancellation/state; it contains no projection algorithm. Server geometry middleware validates declared input CRS/type/bounds before analysis or writes and returns preserved original geometry plus a validity report. Existing polygon validator is strengthened/reused, not copied into another divergent engine.

- [ ] Add a failing Lo19 control-point test: westing/southing `[45803.274,3742119.361]` must transform near `[18.5053429135,-33.8047965672]`; current source returns longitude `19.4946570865`.
- [ ] Add controls east/west of 19°, round trips, swapped axes, NaN/Infinity, unsupported datum/zone, area-of-use, invalid geographic inputs, and analysis center `[0,0]`.
- [ ] Select a PROJ-compatible transform implementation after package/license/runtime review. `proj4` is not currently declared; approval of a dependency is an explicit plan decision at task refinement, not evidence it is installed or survey-certified.
- [ ] Eliminate magnitude-based CRS guessing and Cape Town centroid replacement. Retain original CRS/coordinates and transformation/version/axis/unit lineage.
- [ ] Fail malformed Point/Polygon/MultiPolygon/collections, unclosed rings, duplicate/spike vertices, self-intersection, invalid holes, and unsupported geometry type with structured errors.
- [ ] Use PostGIS `ST_IsValid` when the configured database/provider actually supports it; otherwise report limits of local validation. Do not run `ST_MakeValid` on authoritative geometry implicitly.
- [ ] Prove accepted authoritative coordinates are byte/coordinate-preserved; derived geometry is a separately classified result.
- [ ] Verify normal MapLibre GeoJSON remains longitude/latitude; update contradictory canonical prose/adapters with a security-sensitive governance diff review.

Acceptance: the published Lo19 comparison passes within a documented numerical tolerance, malformed geometry is rejected at actual boundaries, and no claim of survey precision or cadastral certification is added.

### Task 4: Correct map overlay ownership and preserve existing recovery work

**Files:** Modify `src/store/overlayRegistryStore.ts`, `src/contexts/OverlayRegistryContext.tsx`, `src/hooks/useWorkspaceEscape.ts`, `src/hooks/useSpatialToolController.ts`, `src/components/layout/WorkspacePanelLayout.tsx`, `src/pages/app/map/MapSearchZone.tsx`, `MapToolsZone.tsx`, `MapStatusZone.tsx`, and narrowly scoped MapPage consumers; create `src/components/map/DockedHUDToolbar.tsx` and shared overlay contract adjacent to the store.

**Interfaces:** Extend the current canonical store with registered overlay descriptors/lifecycle and owner-controlled close actions. The context remains a compatibility bridge. One application action changes visibility and tool state coherently; a global Escape dispatcher requests the actual owner's dismissal, not merely a lock boolean reset.

- [ ] Preserve failing tests for search/tool exclusivity, modal focus, repeated Escape, drawer state/store drift, resize during open sheets, and hidden interactive controls.
- [ ] Register every overlay with id/type/owner/priority/anchor/state/zLayer/exclusive/dismissible/focusTrap/viewportAware/collisionPolicy plus dismissal/mobile policies.
- [ ] Use lifecycle CLOSED → OPENING → OPEN → FOCUSED → MINIMIZED → CLOSING → CLOSED; allow safe direct transitions under reduced motion/unmount.
- [ ] Implement deterministic precedence: modal > command palette > property drawer > analysis panel > tool panel > HUD > map controls > tooltip. Ownership and reserved layout zones implement this hierarchy; no component-local z-index escalation.
- [ ] Derive drawer/tool/search visibility from canonical state. Opening a major overlay must update actual surfaces, not only a contextual slot while booleans stay open.
- [ ] Correct capture-phase Escape coordination so Radix-owned dismissal/focus remains coherent. Restore focus to the invoking control; hidden panels are inert and inaccessible to tab traversal.
- [ ] Preserve current unified compass/control stack, fixed offsets, tri-panel layout and sheet default; selectively review twelve-layer persistence recovery with backend caps.
- [ ] Browser-verify required compositions, five viewports, keyboard, reduced motion, modal/drawer relationships and screenshot states.

Acceptance: no important interactive surface covers another without an intentional modal/drawer relationship; resize and dismissal work from actual user actions. Historical screenshots are not acceptance evidence.

### Task 5: Unify drawer, comparison, rates, and parcel highlighting

**Files:** Modify `CompareContext.tsx`, `ComparePage.tsx`, `LiveCompareColumn.tsx`, `CompareTray.tsx`, `RightDetailDrawer.tsx` and its property/planning/valuation tabs; create `src/components/property/TariffEstimator.tsx` and a versioned tariff configuration adapter in services. Keep calculations outside JSX.

**Interfaces:** Comparison stores snapshot identity/version and at most four distinct properties. Drawer, columns, ranking, map highlight and CSV consume identical field provenance and values. Rates delegate to `coctFY2025()` for historical FY2025 calculations after validating its authority; current utility estimates select a sourced effective configuration.

- [ ] Test four-property cap, deduplication, replacement/removal, stale snapshot, partial fields, independent source failures, and map highlighting by stable source identity.
- [ ] Remove independently fetched column/snapshot divergence and unconditional live/official claims. Label comparison scores as derived user-weighted analysis, not measured confidence.
- [ ] Display extent, zoning, FAR, coverage, height, GV2025 where that roll is actually sourced, rates, planning/transit/environment constraints and provenance; every unavailable cell explains the missing source.
- [ ] Tariff config carries effectiveFrom/effectiveTo/source/tariffCategory/calculationVersion. Refuse to label unsourced existing constants as current tariffs; show ESTIMATE only with a justified method and inputs.
- [ ] Add browser flow lookup → select → drawer → add/remove four comparisons → highlight → inspect provenance → CSV.

Acceptance: all consumers agree on the same snapshot; municipal valuation, market estimate, user transaction and CapeWise estimate remain distinct; no outdated tariff is silently represented as current.

### Task 6: Deliver one evidence-backed dossier contract

**Files:** Create `src/services/dossierPdfService.ts` as the application PDF orchestration service; modify `dossierModel.ts`, `pdfGenerator.ts`, `PropertyPDFReport.tsx`, `suitabilityDossierService.ts`, drawer export handlers, server generation/verification route, existing MCP dossier tool.

**Interfaces:** Consumes authorized snapshot, optional map image, typed planning/environment sections, generation timestamp/report version and professional-boundary copy. Existing renderers can remain renderers; service owns validation and section eligibility. A digest verifies byte integrity only; any registry verification has a declared scope and lifetime.

- [ ] Test unknown identity/geometry/zoning/value, mixed sources, no image, Unicode property names, long citations, expired evidence and unauthorized tenant export.
- [ ] Remove first-fixture lookup and default erf/zone/value/center from server and suitability export paths. Resolve only source-backed properties or return unavailable/partial.
- [ ] Include identity/cadastral reference/map/zoning/valuation/constraints/environment/provenance/limitations/timestamp/report version.
- [ ] Replace VERIFIED AUTHENTIC/certified/municipal receipt assertions with the exact established verification scope. No synthetic lodged-objection identifier.
- [ ] Require full digest verification where applicable, review public metadata disclosure and restart semantics, and keep tenant exports authorized. Do not add a persistent ledger/schema without a separate migration decision.
- [ ] Generate PDFs in controlled tests, parse text/metadata/page bounds and verify download in Chrome. Confirm missing values survive as unavailable and no unsupported authoritative claims appear.

Acceptance: browser download and PDF content agree with source snapshot; no generated document impersonates statutory approval or professional certification.

### Task 7: Enforce agent spending, evidence and MCP ownership

**Files:** Create `src/agent-core/governor/BudgetGovernor.ts`; modify `src/agent-core/loop.ts`, types/dependencies, tool registry/policies, Gemini/agent server routes, `src/mcp/capewiseMcpServer.ts`; create `server/mcp/spatialServer.ts` as a thin server transport/authorization composition boundary using the existing MCP engine and CLI tools.

**Interfaces:** Pure governor accepts server-established integer-cent limits and reserves cost before execution. Engine fetch is injected through a host/protocol/redirect/deadline policy. MCP sessions bind verified actor, tenant, allowed tools and expiry; stdio keeps an explicit configured actor context without client impersonation.

- [ ] Test zero budget, exact equality, negative/fractional/overflow limits, reservation failure, parallel requests, tool exceptions, recursive plans, missing `$step`, eight-step maximum, and spoofed body identity.
- [ ] Authenticate/bind run, stream, spatial analysis and GIS jobs as appropriate; preserve public municipal/no-cost paths only through an explicit policy.
- [ ] Enforce `requiresAuth`, egress and budgets before handler execution; accounting covers AI calls as well as tools. Request budget alone cannot establish cross-request tenant limits; any shared reservation store must reuse existing persistence with documented atomicity.
- [ ] Bind MCP message/session actor and reject another authenticated user/tenant using the same session ID. Avoid URL-carried credentials; apply rate/deadline/payload bounds.
- [ ] Expose lookup_erf/lookup_parcel/get_zoning_rules/get_valuation/calculate_buffer/calculate_intersection/get_spatial_metadata/get_evidence/export_deal_dossier through existing service contracts; unsupported source tools return unavailable, not fake datasets.
- [ ] Ensure source/clauses/classification survive AI draft outputs; PII scrub before LLM; no unsupported cadastral, zoning, valuation or approval claims.
- [ ] Run hermetic engine/transport tests and demo with controlled providers; then browser-test AI failure, no-evidence and budget-exhausted states without paid API calls.

Acceptance: tool/model execution cannot exceed server limits before rejection; identity/egress/session constraints are actual enforcement, and evidence-free answers cannot assert parcel facts.

## Remaining program tasks

Each task below is independently refined into an executable task brief with exact signatures, failing test code, selected dependency versions and relevant primary source excerpts before implementation. No placeholder feature shell counts as completion.

### Task 8: Planning wizard and heritage screener

**Files:** Create `src/pages/planning/RezoningWizard.tsx`, `src/pages/app/HeritagePage.tsx`; modify existing PlanningPage, planning/heritage services, App routes and drawer links. Reuse reviewed departure/infill recovery behavior.

Deliver structured erf/zoning/proposal/departure/building-line/height/coverage/parking/evidence/motivation steps. Separate national/provincial/municipal/DMS/policy/source/derived/AI interpretation. Legal rules require source clause/effective date/version/applicability/exception review; unknown source never yields compliant/clear. All five SPLUMA principles are review dimensions. AI drafting quotes only verified provided references, labels interpretation and records sources. Heritage uses verified designation/intersection/source lineage; static rectangles are unverified until reconciled. Tests cover stale rules, unsupported zones, unknown heritage coverage, parcel identity failure, missing clauses, resume/review/export and permissions. Browser acceptance covers the wizard and heritage evidence drill-down.

### Task 9: Headless watchlist/cache/transit hooks and resilient OSM

**Files:** Create `useVectorTileCache.ts`, `useTransitCatchment.ts`, `usePropertyWatchlist.ts`, `src/services/osmQueryService.ts`; reuse tileCacheService, useWatchlists, OSM tool/provider and neighborhood service.

Hooks wrap service state/subscriptions/cancellation, not spatial algorithms or provider business logic. Bound watchlist queries, owner/tenant writes and notification access. Exclude tenant-sensitive API data from shared URL caches. Cache only provider-permitted tile resources; no OSM tile bulk prefetch. Transit outputs distinguish radial straight-line proximity, routed walkshed and timetable-dependent catchments; missing network/timetables are unavailable. OSM requests use reviewed endpoint registry, timeout, bounded retry/backoff, cancellation, attribution/ODbL and rate handling. Mirror rotation supports genuine outage only and never evades 429/cooldown limits. Tests cover 429 Retry-After, unavailable mirrors, timeouts, duplicate request dedupe, logout tenant reset, cache expiry/quota/offline and large bounded lists.

### Task 10: AVM and environmental services

**Files:** Create `avmService.ts`, `sentinelStacService.ts`, `floodRiskService.ts`; correct existing valuation, STAC, DatasetAdapter and climate/risk providers rather than retain contradictory methods.

AVM requires actual comparable transactions with type/source/date/attributes, spatial/temporal weighting, ZAR/m², IQR, sample/limitations and GV roll comparison; no feed means unavailable market estimate. STAC discovers conformant collection/item/search links and data assets. Scene metadata is not sampled NDVI. NDVI/NDWI/burn/temporal values require declared bands, scales/masks, area, resolution/date, valid denominators and measured computation. Prefer bounded server-side raster processing; unsupported processing returns unavailable. Flood outputs distinguish authoritative published intersection from heuristic and scenario model, with 1:50/1:100/storm/coastal/catchment/elevation source/resolution/date/model/limitations. Do not call a radial rectangle or constant a flood certificate. Test nodata/cloud/missing bands, temporal comparability, empty comps/IQR/outliers, invalid elevations, unknown coverage and all providers offline. Browser UI shows source and unavailable/estimated states.

### Task 11: Massing, shadows and oblique imagery

**Files:** Create `src/components/3d/MassingSimulator.tsx`, `src/components/map/ObliqueViewer.tsx`; reuse Parcel3DMassingCard, ZoningEnvelopeMassingService, MapLibre extrusion and SunCalc. Update owning overlay zones and drawer links.

Massing accepts evidence-backed or explicitly user-estimated FAR/setback/coverage/height envelope inputs. Estimate is the default label; no approved-envelope claim. Verify southern latitude/date/timezone/solar azimuth conversion with independent fixtures for shadows; disclose flat-terrain/simplified building assumptions. Use existing map WebGL context first. deck.gl/Three.js remain conditional dependency decisions with a measured capability need; lazy-load, stop hidden rendering and dispose resources. Oblique fallback is primary permitted imagery → Mapillary/permitted source → oblique aerial → standard aerial → informative unavailable; do not invent coverage or use a wrong-location image. Tests cover denied imagery, stale/empty assets, render/context loss, visibility cleanup, impossible envelope and reduced motion; browser QA proves fallback and 3D controls.

### Task 12: Workspace administration and enterprise governance

**Files:** Create `src/pages/admin/WorkspacesPage.tsx`; reuse WorkspaceContext and existing admin/tenant pages/API. Add focused server/admin services only where absent; update App route/navigation and audit read model.

Implement tenant/seat/membership/role/branding/settings/audit workflows with server validation and immutable actor/tenant constraints. Seat changes and role assignment are atomic in existing persistence; no client escalation. Distinguish super-admin tenant selection, tenant-admin confined administration, and standard-user forbidden state. Validate invite/create/update/read/audit/upload permissions under emulators with two tenants and expired tokens. Browser acceptance includes real emulator sign-in, save errors, exhausted seats, role changes, unauthorized direct routes, tenant switching and logout. No deployment or live permission change is implied by local implementation acceptance.

## Canonical overlay design

**PROPOSED CHANGE:** Canonical authority stays in `overlayRegistryStore`. A registered descriptor contains `id`, `type`, `owner`, `priority`, `anchor`, lifecycle `state`, `zLayer`, `exclusive`, `dismissible`, `focusTrap`, `viewportAware`, `collisionPolicy`, `dismissalPolicy`, `focusPolicy`, `mobileBehavior` and viewport bounds.

Use deterministic layer tokens and reserved map zones. Desktop left discovery / map / right inspector resize without controls flowing beneath occupied panels. Below 1024px, one active intentional sheet owns its focus/viewport space; closed sheets do not leave clickable hidden elements. Search and tool panels share declared exclusive groups. Legends/status/tooltips are subordinate and yield or reposition when their zone is occupied. Measurements/drawings persist independently of a dismissed panel unless the user explicitly discards them.

Events include requestOpen, opened, focus, minimize, restore, requestClose, closed and ownerUnmount. An overlay owner registers the close callback and invoking focus target; global Escape dismisses one actual surface in precedence order. Animation events cannot resurrect an overlay after navigation/unmount. Reduced motion short-circuits transitional states. Modal owner controls background inertness; resetting a store boolean cannot unlock a still-visible modal.

Document this design in an ADR under `docs/decisions/ADR/` and an overlay contract doc under `docs/architecture/` after approval. Describe implemented behavior only after real browser evidence; do not mark the existing store as satisfying every proposed field.

## API, security and source policy

| Surface | Existing API / proposed action | Required authorization/evidence |
| --- | --- | --- |
| Search | `/api/search`; separate public source lookup/private imports | Verified tenant scope for private resources; server-composed filters; bounded pages; preserve source IDs. |
| Planning | Existing `/api/planning/parcel/:id/*`, suitability and reports | Resolve actual parcel; reject first-fixture fallback; actor/tenant checks for saved/private work; reviewed rule sources. |
| Notes | `/api/db/property-notes/:propertyId` and `:noteId` | Owner/tenant checks on reads/deletes and corresponding SQL/Firestore query; bounded LIMIT. |
| Dossier | `/api/planning/dossier/generate` and `/verify/:sha256` | Authorized source snapshots; full integrity scope; minimize public metadata; no invented official verification. |
| Agent/Gemini | `/api/agent/run`, `/stream`, `/api/gemini`, `/api/spatial-analyze`, GIS job | Server identity, spending/step caps, scrubbed inputs, evidence labels and source-safe fallback. |
| MCP | Existing SSE/messages plus stdio | Actor-bound session/tool scope; no cross-session leakage; typed tool provenance. |
| Uploads | Existing Azure SAS/delete and Storage rules | Preserve user prefix gate; verify type/size/use limits and token claims; no new storage infrastructure. |
| Proxy/providers | Existing `/api/proxy`, injected agent/provider fetch | HTTPS/host/port/deadline/response limits; revalidate redirects, no arbitrary URLs; both egress-contract locations remain in sync. |

## Testing and acceptance evidence

**Baseline VERIFIED RESULT, 2026-10-06:**

| Command | Result | Practical limit |
| --- | --- | --- |
| `npx tsc --noEmit` | PASS, exit 0, no diagnostics | Installed Node 24.15.0; new server directory is not currently in include. |
| `npx eslint --quiet src/` | PASS, exit 0, no diagnostics | Does not certify authorization, statutory truth, all server code or browser layout. |
| `npm run test:quality` | `SUMMARY passed=40 failed=0` | Includes assertions of some currently fabricated identifiers; test intent needs correction. |
| `npm run build` | PASS; `✓ built in 5.47s`, server bundle complete | Two empty-import-meta CJS warnings; 19.8MB server bundle; no runtime/billing test. |
| `npm run security:scan` | PASS; `624 commits scanned`, `no leaks found` | Scan scope/patterns do not establish validity or harmlessness of plaintext development credential literals. |
| `npx tsx scripts/test_spatial_validation.ts` | `RESULTS: 16 Passed, 0 Failed` | Utility range checks; malformed geometry counterexamples still pass another service. |
| `npx tsx scripts/test-dossier-trust.ts` | `23 Passed, 0 Failed`; appendix `27 Passed, 0 Failed` | Client pure-model path; server dossier defaults still differ. |
| `npx tsx scripts/test-gemini-auth.ts` | `18 Passed, 0 Failed` | Source-text assertions, not all agent/Gemini authorization behavior. |
| `npx tsx scripts/test_security_tenant_isolation.ts` | `Passed 14, Failed 0` | Empty-tenant rejection and source-text assertions; no actual two-tenant rule/API test. |
| `node scripts/qa/verify-documented-scripts.mjs` | PASS, 20 claims across six surfaces | Omits stale canonical domain doc; passing output has limited coverage. |
| Chrome browser inspection | BLOCKED, two attempts | Tool error: unable to load browser request-header policy. No browser workflow/screenshot verified this session. |
| Emulator integration / performance trace | NOT RUN | Identity/provider isolation and browser tooling must be established first. |

**Required implementation verification:**

1. Pure units: identifiers/provenance, CRS controls, geometry validity, valuation/tariff effective dates, comparables/IQR, budget preflight, evidence labels and PDF model.
2. Injected integration tests: request auth/tenant/owner, bounded provider failures, proxy redirects, MCP cross-session, AI missing evidence and budget, source packet consistency.
3. Emulator tests: self-create/update escalation, two tenants, roles, resource owner/tenant freeze, invitations, watchlists, notes, storage path/metadata/type limits. Confirm client+Admin endpoints are emulator-only before any write.
4. User behavior tests: keep existing Playwright/axe for layout/native browser interactions. No new Vitest/RTL/MSW lane is necessary for the first slice; add a separate lane only with a clear benefit and dependency review.
5. Release gates under Node 22: actual lint/typecheck/quality/build/security commands plus focused changed-server/agent lint; rerun after final recovery/conflict fixes.
6. Browser evidence and performance report: real browser, actual emulator sign-in, controlled source/provider fixtures visibly labeled for QA, and no hidden auth bypass as security evidence.

Failure matrix for every applicable capability: missing data, invalid CRS/geometry/Null Island, API timeout/429/500, expired session, cross-tenant request, missing permission, AI failure, empty/large dataset, slow/duplicate query, offline, resize, mobile and keyboard-only. Expected behavior and retry policy are explicit per test; no fallback quietly manufactures authority.

## Browser screenshot-state plan

Viewports: **1440×900, 1280×800, 1024×768, 768×1024, 390×844**. Add small-phone 375px/landscape checks where content risk warrants them. Inspect horizontal overflow, touch targets, focus visibility/order, screen-reader names, Escape dismissal and reduced motion in both themes.

| State | Required evidence |
| --- | --- |
| 01-default | Stable loaded shell, known map source status and controls. |
| 02-loading | Intentional skeleton/progress, no layout jump or fabricated result. |
| 03-data-loaded | Source date/availability/classification visible. |
| 04-selected-property | Parcel highlight and drawer agree on identity. |
| 05-overlay-open | One declared overlay, correct anchor/focus/dismissal. |
| 06-secondary-panel-open | Explicit precedence/reserved zone relationship. |
| 07-search-open | Search results and map controls remain accessible. |
| 08-spatial-query-open | AI/tool controls, budget/source states and cancellation. |
| 09-3d-mode | Massing ESTIMATE, navigation/shadow controls accessible. |
| 10-error | User-safe failure, useful retry where applicable. |
| 11-empty | No matches / no selections / no evidence explained. |
| 12-unavailable | Missing provider/rights/imagery/models disclosed. |
| 13-mobile | Single intentional sheet and usable map controls. |
| 14-narrow-viewport | Resize boundary/panel truncation verified. |
| 15-keyboard-focus | Focus rings/order/restoration and Escape demonstrated. |

For map explicitly cover left sidebar + map + right drawer; sidebar + search; sidebar + drawer + tools; 3D; buffer; legend; measurement; AI spatial query; property drawer; multiple competing overlays. Capture desktop/tablet/mobile evidence for search/drawer/compare/planning/AI/admin/errors/empty/unavailable. Workflow gate includes login, load, parcel selection, zoning/valuation, buffer/measure, 3D, planning/compare/export/PDF, tenant denial and logout. A state not exercised is NOT RUN, never a blank PASS row.

## Performance plan

**FACT — build sizes:** MapPage JS 415.20kB / gzip110.47kB; vendor GIS1064.80kB / gzip290.88kB; vendor Firebase634.96kB / gzip194.24kB. These are bundle sizes, not measured load latency/GPU memory.

Measure cold page/map load, drawer opening, search/provider response, spatial query, 3D activation, overlay transition and network waterfall against the preserved baseline. Capture device/browser/environment/provider/cache state. Record frame/resource behavior while hidden/unmounted; browser tools cannot always expose exact GPU memory, so report available measures and limits. Adopt lazy loading, cancellation, indexing/caching or memoization only where measurements and source policy justify them. Compare WeakMap recovery cache against stale/mutated geometry hazards before acceptance. Performance budgets are set from measured baseline/task need, not invented universal timings.

## Risks, rollback and documentation

| Risk | Mitigation / rollback |
| --- | --- |
| Existing dirty work conflicts with recovery/trunk | Immutable copies/hashes and refs; reviewed three-way patches; retain original branch; never reset/clean it. |
| Cached remote is stale | Record audit base; preserve before fetch; reconcile new differences explicitly. |
| Unknown current municipal rights/tariffs | Unavailable/review-required state; no new numeric statutory rules without authoritative source/version review. |
| Old stored synthetic identity/cache looks official | Add classification/eligibility checks; separate reviewed data migration if persisted records need transformation. |
| Security fixes change previously public behavior | Route policy + caller integration + negative tests; approved local capability scope; no insecure rollback that restores escalation. |
| Strict topology rejects existing bad data | Preserve original and return report; no silent geometry repair. |
| PDF digest implies certification | Name exact integrity/source verification scope and public disclosure boundary. |
| Browser tool unavailable | Keep browser gates BLOCKED until tooling works; source tests cannot substitute. |
| Raster/3D expands resource/dependency cost | Existing engine first; bounded processing; new WebGL/dependencies require measured need and explicit decision. |

Rollback uses focused revert commits on the capability branch, restoring safe compatible behavior, and preserved recovery refs/patches. Do not roll back tenant/security protections to make a test pass. No database migration is included; any later migration needs version/deployment order/rollback review first.

After each accepted code slice, dispatch repo docs-writer with the diff, synchronize affected FILE headers/canonical docs, then write the SAST timestamped `.ai-memory/` session note. Maintain statuses in the feature/spatial/statutory/recovery matrices and existing product roadmap. Add ADRs for field-level provenance/unknowns, explicit CRS/topology, overlay ownership, actor-bound agent/MCP, and environmental estimated/unavailable boundaries. Update README/ARCHITECTURE/CHANGELOG only where implemented behavior changed. Do not change handbook freshness to imply unperformed full verification.

Final implementation handover is `docs/ai/capewise-final-handover.md`, created when execution has evidence: changes/recovery/implementation/tests/browser/blocks/risks/dependencies/data/security/performance/commits/rollback/next phase. A planning-only handover must not masquerade as mission completion.

## Planning self-review and release decision

The companion [feature](capewise-feature-matrix.md)/[spatial](spatial-compliance-matrix.md)/[statutory](statutory-boundary-matrix.md)/[recovery](git-recovery-report.md) matrices cover every requested page/component/hook/service/MCP/governor/sanitizer and professional boundary. First-release tasks reuse existing code and address observed P0 trust/security failures; remaining program tasks state actual dependencies and blocked data requirements. Execution task briefs must supply final code/tests and resolved API signatures before dispatch; no task may invent upstream contracts to fill a plan.

**Current decision:** PLAN READY FOR REVIEW; implementation, recovery integration, behavior-level security tests, fresh browser evidence, performance measurements and full acceptance gates are pending. Approval is required at the user-requested planning gate.
