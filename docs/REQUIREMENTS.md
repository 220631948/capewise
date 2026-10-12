<!--
FILE: docs/REQUIREMENTS.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# CapeWise Requirements Register

> **Edition:** 0.2 | **State:** Source-derived requirements and proposed acceptance contracts, **not** code-verified. See [PRODUCT](PRODUCT.md), [BACKLOG](BACKLOG.md), [TRACEABILITY](TRACEABILITY.md). Never interpret a requirement as an implemented feature.

## Scope and requirement convention

- `FR-*`: functional requirements; `NFR-*`: measurable quality constraints; `DATA-*`: evidence and geometry constraints.
- Statuses follow [README](README.md): `CURRENT`, `PARTIAL`, `PLANNED`, `PROPOSED`, `RESEARCH_REQUIRED`, `BLOCKED`.
- An item is *accepted for implementation* only when owner, source paths, affected system, test and approval are supplied in the issue tracker. The status below records October project documents rather than a repository audit.
- Release gates are **logical dependencies**, not promises of a four-week delivery.

## Functional requirements and acceptance evidence

| ID | Priority | Reported maturity | Requirement | Observable acceptance |
|---|---|---|---|---|
| FR-001 | P0 | CURRENT / verify | Resolve address or erf to a unique real parcel and geometry, or an explicit ambiguous/unavailable result | Known Cape Town parcel fixtures resolve correctly; ambiguous and missing identifiers never silently choose a parcel |
| FR-002 | P0 | CURRENT / PARTIAL | Surface valuation, rates, zoning and spatial evidence with source, date, limitations and confidence | Every presented statutory/numeric claim is inspectable; missing data never defaults to fabricated facts |
| FR-003 | P0 | CURRENT / harden | Scope protected workspace operations by authenticated identity, tenant and permitted role | Unauthenticated and cross-tenant negative tests deny read, write, storage and agent actions |
| FR-004 | P0 | PARTIAL | Produce property dossier with claim-to-source linkage, manifest, limitations and verifiable artifact digest | Manifest survives export; changed bytes fail integrity verification |
| FR-005 | P0 | MISSING, target PROPOSED | Add payment/order/subscription lifecycle for one-off reports and paid tiers | Authorized payment grants exactly one entitlement; cancellation, failure, refund and replay cases tested |
| FR-006 | P0 | PROPOSED | Enforce entitlements and quotas at backend cost-bearing and paid feature boundaries | Calling API directly without UI access cannot evade limits; concurrent use cannot double-spend credits |
| FR-007 | P1 | PARTIAL | Complete paid due-diligence dossier journey from selected parcel to preview, purchase/credit, immutable generation and secure download | Failed source/payment/report job shows correct state; no incomplete report labeled verified |
| FR-008 | P1 | PARTIAL | Provide zoning rights / development capacity analysis with versioned City planning rules and advisory status | Exact rule version/source visible; changed nomenclature and unsupported rights handled correctly |
| FR-009 | P1 | PARTIAL | Produce evergreen municipal valuation dispute/revaluation evidence support | Relevant roll/eligibility shown; no expired objection-window promise or guarantee of municipal acceptance |
| FR-010 | P1 | CURRENT / PARTIAL | Work with saved projects, drawings, watchlists, analyses and comparables | Authorization and data ownership verified per operation; attribution is preserved in export |
| FR-011 | P1 | PROPOSED | Provide public parcel teaser and conversion flow without disclosing private/licensed fields | Anonymous user sees only allowable fields; conversion events comply with consent rules |
| FR-012 | P2 | CURRENT / PARTIAL | Offer scoped, metered REST/MCP intelligence to enterprise users | Scoped credentials, tenant identity, audit, budgets, revocation, denial tests before commercial access |

## Data integrity requirements

| ID | Invariant | Required counterexample test |
|---|---|---|
| DATA-001 | Geometry exchanged between API and client has declared CRS; EPSG:4326 coordinate arrays use `[longitude, latitude]` | Swapped axes, inverted longitude, Null-Island and mixed-CRS geometry rejected |
| DATA-002 | Distances and areas use appropriate measurement method and units, not raw latitude/longitude Euclidean lengths | Buffer/area golden fixtures within approved tolerance |
| DATA-003 | Every numeric claim distinguishes authoritative value, derived estimate, stale information and unavailable data | Disconnected source never produces a plausible synthetic statutory number |
| DATA-004 | Source record includes provider, dataset, retrieval time, effective/version time where known, licensing/attribution rights and source record key | Unknown effective date remains unknown; unsupported redistribution blocked |
| DATA-005 | Reports bind a reproducible snapshot of inputs, computation revision, disclaimer and result | Two versions using different source snapshots do not collapse into one falsely identical report |
| DATA-006 | Cross-store migration must preserve a documented authoritative writer and conflict resolution | Simulated Firestore/Postgres partial failure produces recoverable state, not silent divergence |

## Non-functional requirements and measurement strategy

Targets listed as **PROPOSED** and must be baselined prior to approval.

| ID | Quality attribute | Proposed fitness function | Responsible evidence |
|---|---|---|---|
| NFR-001 | Security | Zero unauthorized access to tenant-scoped requests and private reports in the release-specific negative-test matrix | Route/rules tests and security review |
| NFR-002 | Accessibility | Changed critical journeys meet WCAG 2.2 AA target with keyboard and manual checks | Test evidence and screenshots |
| NFR-003 | Correctness | All fixed municipal and CRS regression fixtures pass; no fallback claims on provider errors | Versioned dataset fixtures |
| NFR-004 | Reliability | Provider failures return typed error/stale/unavailable state and do not imply successful calculation | Fault-injection integration tests |
| NFR-005 | Reproducibility | Paid report’s claim/evidence manifest and artifact digest can be checked independently of the current UI state | Golden report + tamper tests |
| NFR-006 | Cost control | Third-party and model requests have tenant/operation attribution, quotas and out-of-budget behavior | Budget exhaustion and concurrency tests |
| NFR-007 | Operability | Each release has a smoke record, error signal, rollout/rollback decision and documented responsible owner | Deployment runbook log |
| NFR-008 | Performance | Establish p50/p95 parcel/search/report time baselines before approving numerical SLOs | Instrumentation in [OBSERVABILITY](OBSERVABILITY.md) |
| NFR-009 | Data protection | No raw property-owner personal information, credentials or unredacted prompts in analytics logs | Redaction/retention/privacy verification |

## Minimum acceptance format

For each item, capture:

```yaml
id: FR-001
status: RESEARCH_REQUIRED
priority: P0
owner: TBD
source_document: docs/REQUIREMENTS.md
code_evidence: []   # verified repository path + commit only
scenario: "Given a known parcel, when user selects it, then a source-backed geometry is shown"
negative_tests: ["invalid ID", "ambiguous erf", "no municipality response"]
security_or_privacy_review: REQUIRED
release_gate: BLOCKED_UNTIL_VERIFIED
```

## Open decisions

1. Which six canonical specification files are present and newer than October 7?
2. Which feature groups are genuinely production-ready versus UI surfaces?
3. What are contracted data redistribution rights for each commercial report section?
4. Who approves official-source interpretation, pricing and legal copy?
5. What numerical performance targets reflect baseline telemetry and available budget?

**Traceability rule:** Every implemented requirement must link to a user journey, feature ticket, current code path, automated/manual tests and actual release evidence. See [TRACEABILITY](TRACEABILITY.md).

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
