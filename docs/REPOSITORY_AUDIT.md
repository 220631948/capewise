<!--
FILE: docs/REPOSITORY_AUDIT.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# CapeWise Source-of-Truth Repository Audit

> **Edition:** 0.2 | **State:** Execution checklist to replace **reported** documentation with repo-verified facts. This sentence records the original 2026-10-08 documentation drafting session. It is historical; a later source review is recorded in docs/audits/CURRENT_STATE_AUDIT.md. The checklist remains a reusable audit procedure. Never check any task off without evidence from the inspected branch.

## Objective

Produce a dated, repeatable map of CapeWise at a known commit before calling the generated Markdown canonical. Compare against any existing `01-PRODUCT-REQUIREMENTS.md` through `06-IMPLEMENTATION-PLAN.md`; do **not** automatically overwrite or duplicate existing approved spec files.

## Read-only inspection order

1. Git status, HEAD, current branch, release/tag baseline, README and docs index.
2. `package.json`, package manager lockfiles, runtime engine, client/server configuration and test scripts.
3. SPA router definitions, lazy imports and route guards; enumerate actual mounted screens, removing dead/commented imports.
4. Express route registrations, handlers, middleware, request validation and auth/role/tenant/quota gates.
5. Firebase Security Rules, custom claims issuance and direct client reads/writes.
6. Firestore collections, Drizzle schemas/migrations, PostgreSQL PostGIS extensions and canonical writes by entity.
7. GIS adapters and dataset fetchers, geometric transforms, cache invalidation, licence/attribution enforcement.
8. PDF/report generators, manifest/version/hash verification, Azure Blob policies and download permissions.
9. MCP/AI tool routing and external model invocation, secret handling, budgets and logging.
10. CI/CD, deployment configs, feature flags, telemetry, backup and recovery evidence.
11. Current browser QA at narrow/wide sizes, keyboard navigation, map tool overlaps and light/dark contrast.
12. Existing ADRs, release plans and tickets for contradictory statements.

## Safe inspection helpers (examples, run only inside the actual repo)

```sh
# Inventory: read-only and intentionally generic
pwd
git status --short
git branch --show-current
git rev-parse HEAD
find . -maxdepth 3 -type f \( -name 'package.json' -o -name '*rules*' -o -name '*config*' \) -not -path '*/node_modules/*' | sort
# Inspect scripts in each existing package.json; do not assume monorepo layout
```

Avoid shell commands that print `.env*` or credentials into logs or AI agent transcripts. Do not use recursive broad secret searches with output that can expose values.

## Evidence ledger template

| Statement | Evidence path + line / runtime result | Commit | Confidence | Doc to edit | Owner |
|---|---|---|---|---|---|
| Actual router and screen count | TBD | TBD | UNVERIFIED | APP_FLOWS, ARCHITECTURE | TBD |
| Auth and tenant guard on all sensitive routes | TBD | TBD | UNVERIFIED | SECURITY, API_CONTRACTS | TBD |
| Firestore/Postgres authoritative writers | TBD | TBD | UNVERIFIED | DATA_MODEL | TBD |
| Exact deployed runtime | TBD | TBD | UNVERIFIED | ARCHITECTURE, DEPLOYMENT | TBD |
| Map CRS/geometry and statutory fallback defects | TBD | TBD | UNVERIFIED | GIS_DATA_GOVERNANCE, TESTING | TBD |
| Dossier format and signature behavior | TBD | TBD | UNVERIFIED | REPORTING_AND_PROVENANCE | TBD |
| Payment/billing implementation status | TBD | TBD | UNVERIFIED | COMMERCIAL_MODEL | TBD |

## Conflict handling

When a repo finding contradicts an October blueprint or previous documentation:

- Document both statements with dates and evidence sources.
- Classify legacy statement `HISTORICAL` or `SUPERSEDED` only after current implementation proof.
- Seek owner approval for architecture or scope changes; never infer a new technology migration from an outdated document.
- Prefer minimal diffs and cross-links over creating a second competing “source of truth.”

## Audit completion criteria

- [ ] Current commit identified and all architecture-dependent factual claims linked to paths.
- [ ] API inventory covers all active mounts, guards and externally billable/cost-bearing operations.
- [ ] Data-owner matrix covers every tenant/private dataset and Firestore/Postgres migration state.
- [ ] GIS sample fixtures prove correct CRS and map focus on known properties.
- [ ] Report, payment, tenancy and AI paths have positive/negative execution evidence.
- [ ] At least core journeys rechecked using actual browser/screenshots on a known release.
- [ ] Proposed architecture choices handled through ADRs and backlog, not quietly described as current.
- [ ] Documentation links and change log checked; source-of-truth handoff approved.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
