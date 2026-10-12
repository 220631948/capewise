<!--
FILE: docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md
PURPOSE: Ranked engineering tasks with evidence, acceptance, tests, ownership and decision blockers.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Source review only; no backlog feature implemented.
-->

# Prioritized Engineering Backlog — 2026-10-09

P0 denotes critical security/data/correctness risk; P1 high-impact reliability/architecture; P2 important maintenance/product; P3 optional. Owners are roles, no estimates or people are invented. Source claims refer to the inspected dirty working tree; deployment is not verified. No backlog item was implemented.

## P0 — Security, spatial, statutory and report trust

### SEC-001 — Close tenant rebinding in onboarding and member invitation
- **Category/status:** Authorization/tenancy; PARTIAL (source gap VERIFIED).
- **Problem/evidence:** server.ts:7108–7202 accepts body tenant/role and writes caller claims without membership proof; :7370–7418 can modify existing account membership without checking its current tenant.
- **Affected modules:** server.ts, onboarding/invite UI, firestore.rules and auth tests.
- **Dependencies:** Owner-approved self-registration, invitation and tenant creation contract; inspect existing memberships.
- **Acceptance:** Role is server-derived; invitation/tenant membership verified; existing account cannot silently rebind; claims/profile changes atomic or recoverable.
- **Tests:** Auth emulator for anonymous/new/existing A-to-B/admin-to-existing-user/inactive or replayed invite/claim failure; direct A/B Firestore denials.
- **Owner role:** Identity/security and backend owners.
- **Decision blocker:** Product owner must choose onboarding and membership lifecycle.

### SEC-002 — Remove privileged invite fallback; redeem atomically
- **Category/status:** Identity lifecycle; PARTIAL.
- **Problem/evidence:** server.ts:7231–7256 auto-seeds privileged invite records; use limit check separated from batch update at :7267, :7329; functions/src/invite.ts:121–175 uses a different contract.
- **Affected modules:** server.ts, functions/src/invite.ts, invite schema/UI/tests.
- **Dependencies:** SEC-001 and invitation data inventory.
- **Acceptance:** No fallback credentials; one contract; transactional expiry/use/claimant checks and recoverable claim failure.
- **Tests:** Concurrent last-use, repeated claimant, expired/inactive, failed claim and HTTP/callable parity.
- **Owner role:** Firebase identity/backend security.
- **Decision blocker:** Confirm whether both entry points remain supported.

### SEC-003 — Verify Firestore tenancy using adversarial direct SDK tests
- **Category/status:** Datastore authorization; RESEARCH_REQUIRED.
- **Problem/evidence:** firestore.rules:143–155 permits owner UID to count as tenant match; workspace/report writes require direct emulator validation (:281–302).
- **Affected modules:** firestore.rules and tenant collections.
- **Dependencies:** Classify public/private ERFs, reports and super-admin behavior.
- **Acceptance:** Real membership required on each protected collection; immutable owner/tenant cannot be spoofed/reassigned; overlapping rules do not widen access.
- **Tests:** Rules emulator A/B read/write/update/delete, anonymous, owner transfer and role escalation.
- **Owner role:** Firebase security owner.
- **Decision blocker:** Owner defines ERF/report visibility.

### SEC-004 — Authorize imported layers before tile cache
- **Category/status:** API/data isolation; PARTIAL.
- **Problem/evidence:** server.ts:4741–4793 resolves geometry by caller layer ID and serves tiles without observed tenant membership check; adjacent property tile path should be included (:4553–4629).
- **Affected modules:** server.ts, layer ownership, cache headers/keys and map tests.
- **Dependencies:** Public layer allowlist and private layer owner model.
- **Acceptance:** Ownership checked before cache hit/miss; private cache access scope separated; public cadastre is explicit.
- **Tests:** Anonymous/B requests against A layer, cold/warm cache, public layer success and access revocation.
- **Owner role:** API/GIS platform.
- **Decision blocker:** Confirm public layer IDs/owner field.

### GIS-001 — Correct Lo19 transform and reject invalid coordinates
- **Category/status:** GIS correctness; PARTIAL (counterexample verified offline).
- **Problem/evidence:** cctOpenDataClient.ts:172,181 returned longitude 19.494657 where local PROJ gives 18.505343; :183 substitutes plausible locations for invalid inputs.
- **Affected modules:** GIS source connector and all transform consumers.
- **Dependencies:** Authoritative CRS/axis metadata for each upstream source.
- **Acceptance:** Declared transformation matches approved fixtures; invalid/missing/out-of-area coordinates remain structured unavailable; never substitute Cape Town.
- **Tests:** CRS golden fixtures, axis/sign, Null Island, NaN/infinity, wrong SRID and lookup-to-export.
- **Owner role:** GIS/spatial engineer.
- **Decision blocker:** Confirm actual CRS per endpoint.

### GIS-002 — Preserve source SG26 identifiers
- **Category/status:** Parcel identity; PARTIAL (collisions reproduced).
- **Problem/evidence:** src/types/domain.ts:310–320 and useErfSearch.ts:516–520 infer keys from ERF/suburb labels; distinct test inputs collide.
- **Affected modules:** Search, join/cache keys, export and dossier identity.
- **Dependencies:** Official key schema; review persisted inferred keys.
- **Acceptance:** Only source key is authoritative; absent/ambiguous stays unavailable and cannot join official data.
- **Tests:** Same ERF in different suburbs, long IDs, leading zeros, missing key, end-to-end selection/export.
- **Owner role:** Parcel identity/data owner.
- **Decision blocker:** Confirm authoritative key field per provider.

### GIS-003 — Remove official-looking parcel fallback values
- **Category/status:** Provenance/statutory truth; PARTIAL.
- **Problem/evidence:** cctOpenDataClient.ts:759–775 inserts SR1/R2.1m as live/verified; synthetic records carry City/year labels (capeTownMunicipalSearch.ts:287–304) and reach regular suggestions (useErfSearch.ts:393–398).
- **Affected modules:** Connector, synthetic fixtures, selection/comparison/export/report.
- **Dependencies:** Field-level provenance and unavailable UI contract.
- **Acceptance:** Source, record, retrieval/effective date/status survive flows; synthetic remains synthetic; unavailable fields never enter statutory math.
- **Tests:** Missing/partial/provider-failed/synthetic-selected cases through report/export.
- **Owner role:** Data provenance/product owner.
- **Decision blocker:** Product owner chooses synthetic search treatment.

### GIS-004 — Validate geometry at every write/analysis boundary
- **Category/status:** Spatial correctness; PARTIAL.
- **Problem/evidence:** SpatialComputationService.ts:404 accepted out-of-range Point, empty Point and open Polygon in offline probes.
- **Affected modules:** Shared validator, imports, drawing/save, analysis and agent API.
- **Dependencies:** CRS and out-of-area contract; policy for invalid authoritative input.
- **Acceptance:** Finite/range/Null Island/ring/topology checks at all boundaries; invalid source is surfaced, not repaired silently.
- **Tests:** Invalid examples, holes/multipart/self-intersection and valid draw/import/save/analyze fixtures.
- **Owner role:** GIS/backend.
- **Decision blocker:** Define global vs Cape Town limits per operation.

### GIS-005 — Fail closed when planning evidence is missing
- **Category/status:** Planning/statutory truth; PARTIAL.
- **Problem/evidence:** PlanningScreeningService.ts:128–163,241–277 defaults zoning/area and may produce clear language with fixed version labels.
- **Affected modules:** Planning service/API/pages/evidence/report.
- **Dependencies:** Current official source/rule version and advisory wording.
- **Acceptance:** Missing/stale/conflicting evidence becomes insufficient/review required; no compliance/clear conclusion without current source/date.
- **Tests:** Missing, stale, outage, conflict and sourced bounded result in API/PDF/AI.
- **Owner role:** Planning and evidence owners.
- **Decision blocker:** Owner/legal review of source and claim vocabulary.

### VAL-001 — Route rates through one versioned calculation
- **Category/status:** Valuation correctness; PARTIAL (divergence verified).
- **Problem/evidence:** Hardcoded factors at valuationAppealService.ts:79, siteAssemblyService.ts:165, RatesScorecard.tsx:132, ValuationAppealStudioDrawer.tsx:212–213, CadastreDataTableModal.tsx:363, SpatialSuitabilityStudioDrawer.tsx:435 and postgres-planning-schema.sql:294–299; legacy method differs from canonical (SpatialComputationService.ts:314,321; LiveCompareColumn.tsx:143).
- **Affected modules:** Listed services/UI/SQL and exports.
- **Dependencies:** Owner/legal confirmation of rate table and effective year.
- **Acceptance:** All calculations use one fiscal-year-aware service; values agree across views/API/export; source year/assumptions disclosed.
- **Tests:** Residence/business, rebates, years, boundary cases and compare/export parity.
- **Owner role:** Municipal valuation owner.
- **Decision blocker:** Current statutory rate authority is UNKNOWN.

### REP-001 — Define a durable and truthful report artifact seal
- **Category/status:** Report integrity; PARTIAL.
- **Problem/evidence:** server.ts:6431–6677 hashes selected JSON, stores in-memory Map, accepts prefix checks while PDF claims authentic/immutable (:6532,:6676).
- **Affected modules:** Generate/verify API, PDF, artifact store, ADR-003.
- **Dependencies:** Owner-approved artifact/signing/retention contract; ADR-003 remains Proposed.
- **Acceptance:** Bind all displayed claims/source versions/computation and PDF bytes; exact digest recomputation with trusted durable issuer record; honest verification labels and private download access.
- **Tests:** Change every claim/byte; missing source; restart/multi-instance; revoke recipient access.
- **Owner role:** Report/evidence architecture and security.
- **Decision blocker:** Approve/revise ADR-003 before migration design.

## P1 — High impact follow-up

### SEC-005 — Bind stream and MCP sessions to principal
- **Category/status:** Agent security; PARTIAL. **Problem/evidence:** server.ts:5028–5304 does not consistently bind verified principal to request/session. **Affected modules:** server.ts, src/agent-core and src/mcp. **Dependencies:** API-key to tenant identity policy. **Acceptance:** UID/tenant derived from auth and each session is owner-bound. **Tests:** forged body identity ignored; B cannot replay A. **Owner:** Agent/API security. **Blocker:** Approve external MCP identity model.

### SEC-006 — Authenticate GIS Cloud Function before writes/provider calls
- **Category/status:** Serverless security/cost; PARTIAL. **Problem/evidence:** functions/src/gisAgent.ts:105–159 trusts body userId without observed auth. **Affected modules:** Function/export/tests. **Dependencies:** tenant identity contract. **Acceptance:** Invalid callers denied before write/model request. **Tests:** emulator denial confirms zero writes and provider calls. **Owner:** Firebase security. **Blocker:** Decide public invocation vs retire export.

### SEC-007 — Reject client tenant header without membership
- **Category/status:** Planning authorization; PARTIAL. **Problem/evidence:** server.ts:6125–6133,6271–6288 can use x-tenant-id when token has no tenant. **Affected modules:** resolver/submission API. **Dependencies:** SEC-001 and public participation model. **Acceptance:** Membership or explicit public scope only. **Tests:** forged header, A/B and super-admin cases. **Owner:** Backend/planning. **Blocker:** Decide public participation scope.

### REP-002 — Authenticate approval and define signed content
- **Category/status:** Report provenance; PARTIAL. **Problem/evidence:** EvidenceFindingService.ts:109 accepts verified=true; ReportPreflightService.ts:137–154,242–294 omits title/approval. **Affected modules:** evidence/preflight API/UI. **Dependencies:** REP-001 and reviewer policy. **Acceptance:** Server-backed approval; every material field bound; signature name matches actual assurance. **Tests:** forged reviewer and per-field tampering. **Owner:** Evidence/security. **Blocker:** Define approver authority.

### COM-001 — Decide payment provider and trusted entitlement ledger
- **Category/status:** Commercial; PROPOSED, implementation not located in bounded search. **Problem/evidence:** No verified checkout/webhook/durable ledger; per-run budget is not purchase entitlement. **Affected modules:** future billing API/storage/webhooks/dossier. **Dependencies:** SEC-001–007, GIS-001–005, REP-001. **Acceptance:** server-authored entitlement; signed idempotent payment events; atomic usage/refund/reconciliation. **Tests:** replay, concurrency, refund, wrong tenant/out-of-budget. **Owner:** Product/payments/security. **Blocker:** Resolve COM-01 vs FEAT-COMM-001/002 provider, priority and price hypotheses; nothing selected here.

### OPS-001 — Establish deployment and recovery evidence
- **Category/status:** Operations; RESEARCH_REQUIRED. **Problem/evidence:** config does not prove live versions/IAM/backups/restore. **Affected modules:** Firebase/Azure/database/release. **Dependencies:** environment access/service owner. **Acceptance:** dated health/build/permission evidence and restore drill without secrets. **Tests:** staging smoke and backup recovery. **Owner:** Platform/release. **Blocker:** Environment access.

## P2/P3 — Documentation and governance

### DOC-001 — Maintain requirement and ADR ID crosswalk
- **Category/status:** Documentation traceability; PLANNED/P2. **Evidence:** product FRs collide with requirements IDs; three ADR namespaces. **Affected modules:** PRODUCT, REQUIREMENTS, TRACEABILITY, decisions. **Dependencies:** owner decisions. **Acceptance:** Each requirement maps by full ID/path to authority; hypotheses stay distinct. **Tests:** ID/link check. **Owner:** Product/docs. **Blocker:** Select future canonical namespace.

### DOC-002 — Track three root suite Markdown files
- **Category/status:** Documentation portability; COMPLETED/P2. **Evidence:** `.gitignore:76` wildcard previously ignored these files; negations `!/ARCHITECTURE.md`, `!/DESIGN.md`, `!/CONTRIBUTING.md` were authorized and added. Root files are now tracked and committable. **Affected modules:** .gitignore and docs. **Dependencies:** None. **Acceptance:** Exact negations; git status lists all 3. **Tests:** git check-ignore and status. **Owner:** Repository maintainer. **Blocker:** None (resolved).

### DOC-003 — Decide taxonomy migration after crosswalk
- **Category/status:** Documentation architecture; PROPOSED/P3. **Evidence:** flat docs coexist with product/features/planning. **Affected modules:** docs navigation/specs. **Dependencies:** DOC-001. **Acceptance:** one authority per topic, preserved history, all links updated. **Tests:** repository link/anchor scan. **Owner:** Product/docs. **Blocker:** Owner choice on coexistence.

### DOC-004 — Review proposed ADR-001 through ADR-004
- **Category/status:** Architecture governance; PARTIAL/P2. **Evidence:** Formally reviewed and approved ADR-001 (Identity & Tenancy) and ADR-002 (Spatial Coordinates) on 2026-10-09; ADR-003 (Report Artifacts) and ADR-004 (Commercial Ledger) remain Proposed pending backend implementation. **Affected modules:** docs/decisions/. **Dependencies:** Backend implementation of dossier hash and commercial ledger. **Acceptance:** Explicit owner decision with rationale, compatibility, tests and path-based supersession. **Tests:** Lifecycle/link review. **Owner:** Product and domain architects. **Blocker:** None for ADR-001/002; awaiting implementation slices for ADR-003/004.

### DOC-005 — Refresh line citations after implementation changes
- **Category/status:** Documentation correctness; PLANNED/P2. **Evidence:** canonical valuation citation drift. **Affected modules:** AGENTS.md §5 and valuation domain doc. **Dependencies:** fresh source search. **Acceptance:** current file:line citations resolve and stale locations marked historical. **Tests:** source reference audit. **Owner:** Domain docs maintainer. **Blocker:** Update on authorized code change.

Security, GIS, rates and report integrity gates precede revenue work. This backlog does not authorize implementation.
