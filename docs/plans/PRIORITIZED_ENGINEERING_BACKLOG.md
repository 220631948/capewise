<!--
FILE: docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md
PURPOSE: Ranked engineering tasks with evidence, acceptance, tests, ownership and decision blockers.
LAST-VERIFIED: 2026-11-14 (OBS-001 audit write target corrected to `/platform/auditLogs/entries`; legacy `/__platform__/superadmin/auditLogs` is read-only historical)
CHANGE NOTES:
  - 2026-11-14: Corrected OBS-001 audit write target from `/__platform__/superadmin/auditLogs` to `/platform/auditLogs/entries` (server Admin SDK); legacy collection is read-only historical.
  - 2026-10-12: SEC-001 reconciled to implemented source (dea33ca) with contract-test evidence. 2026-10-12 post-implementation pass reconciled SEC-002 (PBI-019), SEC-008 (PBI-001), OBS-001 (PBI-018), and DOC-004 (ADR-001/002 body reconciliation) to implemented/verified status.
-->

# Prioritized Engineering Backlog — 2026-10-12

P0 denotes critical security/data/correctness risk; P1 high-impact reliability/architecture; P2 important maintenance/product; P3 optional. Owners are roles, no estimates or people are invented. Source claims refer to the inspected dirty working tree; deployment is not verified.

**Update 2026-10-12 (post-implementation reconciliation):** `SEC-001` was implemented in commit `dea33ca` (28/28 PASS). On `2026-10-12`, `SEC-008` (`PBI-001` maps session auth, 3/3 PASS), `OBS-001` (`PBI-018` immutable audit logging, 6/6 + 4/4 PASS), `SEC-002` (`PBI-019` atomic multi-seat tenant invitations, 7/7 PASS), and `DOC-004` (`ADR-001`/`ADR-002` body reconciliation to `Adopted Decision`) were implemented and verified locally (`npm run test:quality` 40/40 PASS).

## P0 — Security, spatial, statutory and report trust

### SEC-001 — Close tenant rebinding in onboarding and member invitation
- **Category/status:** Authorization/tenancy; IMPLEMENTED in source (commit dea33ca, 2026-10-09); runtime verification open.
- **Problem/evidence (historical gap):** onboarding accepted body tenant/role and wrote caller claims without membership proof; member update could rebind an existing account.
- **Current implementation:** /api/onboard sanitizes tenantId, rejects cross-tenant rebind 409 TENANT_REBIND_FORBIDDEN (server.ts:7135) and existing-tenant takeover by non-owner/non-super 409 TENANT_ALREADY_EXISTS (:7151), and forces non-super target role to tenant_admin; /api/add-member rejects silent cross-tenant account and custom-claims rebinding 409 (:7459,:7467); /api/invite/validate rejects cross-tenant rebinding (:7308–7318). Verified by scripts/test_security_tenant_isolation.ts — 28/28 PASS (2026-10-09).
- **Affected modules:** server.ts, scripts/test_security_tenant_isolation.ts, onboarding/invite UI, firestore.rules and auth tests.
- **Dependencies:** Owner-approved self-registration, invitation and tenant creation contract; inspect existing memberships.
- **Acceptance (met in source):** Role is server-derived for non-super callers; invitation/tenant membership verified; existing account cannot silently rebind.
- **Acceptance (open):** Firestore emulator A/B runtime allow/deny matrix; onboarding/invite/tenant lifecycle owner decision; member-update runtime tests.
- **Tests:** Contract suite passes; emulator suite for anonymous/new/existing A-to-B/admin-to-existing-user/inactive or replayed invite/claim failure still required.
- **Owner role:** Identity/security and backend owners.
- **Decision blocker:** Product owner must choose onboarding and membership lifecycle.

### SEC-002 — Remove privileged invite fallback; redeem atomically
- **Category/status:** Identity lifecycle; IMPLEMENTED in source (2026-10-12, `PBI-019` / `FEAT-ADM-002`).
- **Problem/evidence (historical gap):** server.ts previously auto-seeded privileged invite records (`COCT-MEM-998`, `PRO-CAPE-101`); use limit check was separated from batch update; `functions/src/invite.ts` used a divergent contract.
- **Current implementation:** Removed hardcoded fallback seeding (`server.ts:7560–7700`); unified Express (`server.ts:7560–8030`) and Firebase Callable (`functions/src/invite.ts:106–250`) on `/tenant_invites/{code}` via `src/services/tenancy/TenantInviteService.ts` using `db.runTransaction` for atomic expiry, seat quota, email lock, idempotency, and `409 CROSS_TENANT_REBIND_FORBIDDEN` checks; locked client access in `firestore.rules:204–212`; added admin CRUD (`POST/GET/DELETE /api/admin/invites`) and `TenantInviteManager.tsx`.
- **Affected modules:** `src/services/tenancy/TenantInviteService.ts`, `server.ts`, `functions/src/invite.ts`, `firestore.rules`, `src/components/admin/TenantInviteManager.tsx`, `scripts/pbi019.tenant_invites.test.ts`.
- **Dependencies:** SEC-001 and `FEAT-ADM-002`.
- **Acceptance (met in source):** Zero fallback credentials; unified contract across Express and Callable; transactional redemption and admin revocation; verified by `scripts/pbi019.tenant_invites.test.ts` (7/7 PASS, 2026-10-12).
- **Tests:** `npx tsx scripts/pbi019.tenant_invites.test.ts` (7/7 PASS) + `scripts/firestore_rules.static.test.ts` (4/4 PASS).
- **Owner role:** Firebase identity/backend security.
- **Decision blocker:** None (resolved in `FEAT-ADM-002` / `SPEC-UPDATE-014`).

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
- **Problem/evidence:** Hardcoded factors at valuationAppealService.ts:79, siteAssemblyService.ts:165, RatesScorecard.tsx:132, ValuationAppealStudioDrawer.tsx:212–213, CadastreDataTableModal.tsx:363 and SpatialSuitabilityStudioDrawer.tsx:435; legacy method differs from canonical (SpatialComputationService.ts:314,321; LiveCompareColumn.tsx:143). The SQL mirror was retired 2026-10-28.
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

### SEC-008 — Authenticate /api/maps/session
- **Category/status:** API authorization; IMPLEMENTED in source (2026-10-12, `PBI-001` / `FEAT-ADM-001`).
- **Problem/evidence (historical gap):** `server.ts` maps-session handler previously enforced only a rate limiter and Google API-key presence check without `requireAuth()`.
- **Current implementation:** `POST /api/maps/session` now enforces `requireAuth()` (`server.ts:4156–4217`), removes `VITE_GOOGLE_MAPS_*` backend credential fallbacks, partitions the server-side session cache by `authedTenant` (`${tenantKey}:${mapType}:${language}:${region}`), and passes `Authorization: Bearer ${token}` from `src/hooks/useGoogleMapTiles.ts:74–90`.
- **Affected modules:** `server.ts`, `src/hooks/useGoogleMapTiles.ts`, `scripts/route-auth-parity.test.ts`.
- **Dependencies:** SEC-001 principal-resolution pattern (`requireAuth`).
- **Acceptance (met in source):** `requireAuth()` enforced; tenant-partitioned session cache; verified by `scripts/route-auth-parity.test.ts` (3/3 PASS, 2026-10-12).
- **Tests:** `npx tsx scripts/route-auth-parity.test.ts` (3/3 PASS).
- **Owner role:** API/backend security.
- **Decision blocker:** None (resolved).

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
- **Category/status:** Commercial; PARTIAL in source (provider-agnostic adapter + entitlement middleware implemented; live PSP merchant decision gated on RES-005). **Problem/evidence:** `src/services/billing/PaymentGatewayService.ts` and `src/server/entitlementGuard.ts` (`server.ts:6605–6998`) implement HMAC webhook verification and Firestore transaction credits (22/22 unit/integration tests pass), while live PayFast vs Stitch vs Peach merchant contracting awaits RES-005 / ADR-004. **Affected modules:** billing API/storage/webhooks/dossier. **Dependencies:** RES-005, ADR-004. **Acceptance:** server-authored entitlement; signed idempotent payment events; atomic usage/refund/reconciliation. **Tests:** replay, concurrency, refund, wrong tenant/out-of-budget. **Owner:** Product/payments/security. **Blocker:** Resolve RES-005 live PSP merchant selection and approve ADR-004.

### OPS-001 — Establish deployment and recovery evidence
- **Category/status:** Operations; RESEARCH_REQUIRED. **Problem/evidence:** config does not prove live versions/IAM/backups/restore. **Affected modules:** Firebase/Azure/database/release. **Dependencies:** environment access/service owner. **Acceptance:** dated health/build/permission evidence and restore drill without secrets. **Tests:** staging smoke and backup recovery. **Owner:** Platform/release. **Blocker:** Environment access.

### SEC-009 — Tenant-scope /api/context/property-dossier
- **Category/status:** API tenancy; PLANNED (2026-10-09 verification pass).
- **Problem/evidence:** server.ts:3539–3549 authenticates (401 + verifyIdToken) but no tenantId scoping observed on the dossier assembly — authentication without tenant isolation.
- **Affected modules:** server.ts dossier route, dossier service.
- **Dependencies:** SEC-001 principal resolution; dossier data inventory.
- **Acceptance:** server-side tenantId filter on assembly; cross-tenant 403; A/B isolation test.
- **Tests:** anonymous, A-authenticated-B-target, super-admin override.
- **Owner role:** Backend/tenancy.
- **Decision blocker:** Confirm dossier visibility contract (public vs tenant-scoped).

### OBS-001 — Structured audit logging for security-sensitive routes
- **Category/status:** Observability/compliance; IMPLEMENTED in source (2026-10-12, `PBI-018` / `FEAT-ENT-001` / `ENAB-014`).
- **Problem/evidence (historical gap):** audit logging was previously absent in `server.ts`.
- **Current implementation:** `src/services/audit/AuditLogService.ts` writes immutable append-only audit logs to `/tenants/{tenantId}/auditLogs/{logId}` and `/platform/auditLogs/entries/{logId}` with salted SHA-256 IP hashing (`hashIpAddress`) and recursive secret redaction (`redactAuditMetadata`); client writes blocked in `firestore.rules:189–285` (legacy `/__platform__/superadmin/auditLogs` and `/audit_logs` are read-only historical); `GET /api/admin/audit-logs` (`server.ts:2822–2920`) wired to `src/components/admin/RBACDiagnosticView.tsx:50–130` with mock `superadmin123` fallback removed.
- **Affected modules:** `src/services/audit/AuditLogService.ts`, `server.ts`, `firestore.rules`, `src/components/admin/RBACDiagnosticView.tsx`, `scripts/pbi018.audit_logging.test.ts`.
- **Dependencies:** SEC-001/SEC-008 principal resolution.
- **Acceptance (met in source):** Structured events (`actorUid`, `tenantId`, `action`, `outcome`, `ipHash`, redacted `metadata`); zero secrets/raw IPs in logs; verified by `scripts/pbi018.audit_logging.test.ts` (6/6 PASS) and `scripts/firestore_rules.static.test.ts` (4/4 PASS).
- **Tests:** `npx tsx scripts/pbi018.audit_logging.test.ts` (6/6 PASS) + `npx tsx scripts/firestore_rules.static.test.ts` (4/4 PASS).
- **Owner role:** Backend/observability.
- **Decision blocker:** None (resolved).

## P2/P3 — Documentation and governance

### DOC-001 — Maintain requirement and ADR ID crosswalk
- **Category/status:** Documentation traceability; PLANNED/P2. **Evidence:** product FRs collide with requirements IDs; three ADR namespaces. **Affected modules:** PRODUCT, REQUIREMENTS, TRACEABILITY, decisions. **Dependencies:** owner decisions. **Acceptance:** Each requirement maps by full ID/path to authority; hypotheses stay distinct. **Tests:** ID/link check. **Owner:** Product/docs. **Blocker:** Select future canonical namespace.

### DOC-002 — Track three root suite Markdown files
- **Category/status:** Documentation portability; COMPLETED/P2. **Evidence:** `.gitignore:76` wildcard previously ignored these files; negations `!/ARCHITECTURE.md`, `!/DESIGN.md`, `!/CONTRIBUTING.md` were authorized and added. Root files are now tracked and committable. **Affected modules:** .gitignore and docs. **Dependencies:** None. **Acceptance:** Exact negations; git status lists all 3. **Tests:** git check-ignore and status. **Owner:** Repository maintainer. **Blocker:** None (resolved).

### DOC-003 — Decide taxonomy migration after crosswalk
- **Category/status:** Documentation architecture; PROPOSED/P3. **Evidence:** flat docs coexist with product/features/planning. **Affected modules:** docs navigation/specs. **Dependencies:** DOC-001. **Acceptance:** one authority per topic, preserved history, all links updated. **Tests:** repository link/anchor scan. **Owner:** Product/docs. **Blocker:** Owner choice on coexistence.

### DOC-004 — Review proposed ADR-001 through ADR-004
- **Category/status:** Architecture governance; PARTIAL/P2 (ADR-001 and ADR-002 COMPLETED/RECONCILED on 2026-10-12; ADR-003 and ADR-004 remain Proposed). **Evidence:** Formally reviewed, approved, and reconciled file bodies of `docs/decisions/ADR-001-identity-and-tenancy.md` and `docs/decisions/ADR-002-spatial-coordinate-contract.md` (`Adopted Decision`, decision maker, effective commit, migration & verification evidence recorded on 2026-10-12); `ADR-003` (Report Artifacts) and `ADR-004` (Commercial Ledger) remain `Proposed` pending production KMS/PSP decisions. **Affected modules:** `docs/decisions/`. **Dependencies:** Production KMS/HSM decision for ADR-003; RES-005 payment provider decision for ADR-004. **Acceptance:** Explicit owner decision with rationale, compatibility, tests and path-based supersession. **Tests:** Lifecycle/link review. **Owner:** Product and domain architects. **Blocker:** None for ADR-001/002 (resolved); awaiting production KMS/PSP decisions for ADR-003/004.

### DOC-005 — Refresh line citations after implementation changes
- **Category/status:** Documentation correctness; PLANNED/P2. **Evidence:** canonical valuation citation drift. **Affected modules:** AGENTS.md §5 and valuation domain doc. **Dependencies:** fresh source search. **Acceptance:** current file:line citations resolve and stale locations marked historical. **Tests:** source reference audit. **Owner:** Domain docs maintainer. **Blocker:** Update on authorized code change.

Security, GIS, rates and report integrity gates precede revenue work. This backlog does not authorize implementation.
