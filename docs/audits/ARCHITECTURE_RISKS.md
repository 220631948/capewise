<!--
FILE: docs/audits/ARCHITECTURE_RISKS.md
PURPOSE: Rank source-backed security, GIS, valuation, report and documentation risks.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Ratings include confidence limits; no deployment exploit is presumed.
-->

# Architecture Risks — 2026-10-09

P0 means resolve before broad tenant or paid release; it does not authorize implementation. Exploit likelihood is UNKNOWN when deployment/data access was not tested. Source flaws do not themselves prove deployed exploitation.

## P0 — high-impact trust and correctness risks

| ID | Evidence and impact | Confidence / likelihood | Mitigation and dependency |
|---|---|---|---|
| R-SEC-01 | /api/onboard accepts request tenant/role and writes caller claims without membership check (server.ts:7108–7202). | Source path verified; live exploit not tested. | Define approved onboarding; server resolves role, verifies membership/invite, updates atomically. SEC-001. |
| R-SEC-02 | /api/add-member may overwrite an existing account without checking previous tenant (server.ts:7370–7418). | Source path verified; account/data/deployment unknown. | Prevent silent tenant rebind; test A admin cannot move B member. SEC-001. |
| R-SEC-03 | Invite path auto-seeds privileged records and checks limit outside batch; callable schema differs (server.ts:7231–7256,7267,7329–7342; functions/src/invite.ts:121–175). | Source verified; replay/concurrency not tested. | Remove fallback, unify contract, transactional use limit, expiry/replay tests. SEC-002. |
| R-SEC-04 | Firestore tenant helper accepts owner UID as match (firestore.rules:143–155), with workspace rules requiring direct adversarial test. | Rules source verified; emulator/deployed behavior UNKNOWN. | Require real tenant membership, pin owner/tenant fields, test every collection/read/write. SEC-003. |
| R-SEC-05 | Imported geometry keyed by layer ID and tile cache served without observed tenant authorization (server.ts:4741–4793; earlier middleware :301,638,648–649). | Code path; backing data/deployment UNKNOWN. | Authorize before cache hit/miss; tenant-aware cache/headers; anonymous and A/B cold/warm tests. SEC-004. |
| R-GIS-01 | Lo19 transform sign/longitude fails local golden fixture and substitutes valid-looking coordinates for invalid inputs (cctOpenDataClient.ts:145,172–183). | High on tested function; all CRS ingress paths not audited. | Explicit CRS + approved transformation + fixtures; preserve invalid/unavailable. GIS-001. |
| R-GIS-02 | SG26 derived from ERF/suburb labels collides for distinct inputs (types/domain.ts:310–320; useErfSearch.ts:516–520). | Deterministic local collision. | Keep source identifiers only; absent remains unavailable. GIS-002. |
| R-GIS-03 | Parcel fallback labels fabricated SR1/R2.1m values as live/verified; missing planning evidence may yield clear (cctOpenDataClient.ts:759–775; PlanningScreeningService.ts:128–163,241–277). | Source verified; official legal/effective dates not assessed. | UNKNOWN/REVIEW state; field provenance; prohibit statutory claims from defaults. GIS-003/005. |
| R-GIS-04 | Shared geometry validator accepts tested out-of-range/empty/open-ring shapes (SpatialComputationService.ts:404). | High on counterexamples; full call graph not audited. | Enforce bounds/topology/CRS at operation and persistence boundaries. GIS-004. |
| R-VAL-01 | Rate callers bypass canonical formula; local R1m/SR1 output differs 312 vs 446.25 monthly (SpatialComputationService.ts:314,321; matrix lists callers). | Implementation verified; current statutory rates UNKNOWN. | One versioned rate service, golden parity and authoritative tariff/date review. VAL-001. |
| R-REP-01 | Selective JSON digest in process Map, prefix lookup, PDF text says authentic/immutable (server.ts:6431–6677). | Source verified; deployment persistence unknown. | Approved contract; bind PDF bytes and assertions, trusted durable record, precise verification language. REP-001. |

## P1 — high-impact follow-up

| ID | Evidence / impact | Mitigation |
|---|---|---|
| R-SEC-06 | Agent stream/MCP does not consistently bind verified principal to session (server.ts:5028–5304). | Bind UID/tenant, test B cannot replay A session; SEC-005. |
| R-SEC-07 | Cloud Function gisAgent trusts request userId and may write/call model without observed auth (functions/src/gisAgent.ts:105–159). | Authenticate/authorize before write or spend; verify deployed IAM; SEC-006. |
| R-SEC-08 | Planning resolver can fall back to x-tenant-id without token tenant (server.ts:6125–6133,6271–6288). | Require verified membership or explicit public scope; SEC-007. |
| R-REP-02 | Client preflight trusts verified=true and omits title/approval from digest (EvidenceFindingService.ts:109; ReportPreflightService.ts:137–154,242–294). | Authenticated server approval and explicit hashed fields; tamper tests. |
| R-REP-03 | PDF/model builders may treat generic value or missing environmental data as official/low/none (dossierModel.ts:125–132,234,286; dossierPdfService.ts:55–56,170–171). | Field provenance and unavailable states in every output builder. |
| R-COM-01 | No verified paid entitlement ledger; per-run estimate is not billing authority (loop.ts:133–148; firestore.rules:272–273). | Remain PROPOSED until trust gates/provider decisions and atomic ledger tests. |
| R-OPS-01 | Backups, restore, production IAM, deployed versions and alerts not probed. | Obtain dated evidence/restore drill before recovery or SLA claims. |

## P2 — documentation risks

| ID | Evidence | Mitigation |
|---|---|---|
| R-DOC-01 | Three ADR namespaces collide; supplied ADRs are Proposed. | Full path citations; no renumber or implicit approval. |
| R-DOC-02 | Initial wildcard ignored root suite; concurrent negations now make paths untracked and Git-visible. | Review and publish concurrent .gitignore edit independently. |
| R-DOC-03 | Flat suite coexists with product/features/planning contracts. | Maintain crosswalk; no taxonomy migration without review. |
| R-DOC-04 | Historical price/legal/source claims can read as current. | Keep hypotheses/dates visible; require owner/legal verification. |

No production exploit or likelihood rating is asserted without deployment evidence. See implementation matrix and prioritized backlog.
