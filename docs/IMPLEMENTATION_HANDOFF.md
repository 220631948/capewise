<!--
FILE: docs/IMPLEMENTATION_HANDOFF.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# AI Coding-Agent Documentation Reconciliation Task

> **Mode:** PLAN → INSPECT → COMPARE → DOCUMENT → REVIEW. **No feature implementation or broad refactor until separately approved.** Source repo path, branch and commit must come from the user's current workspace, not assumptions.

## Agent mission

Reconcile the CapeWise documentation v0.2 suite with the actual CapeWise repository. Preserve verified source-of-truth files and make this documentation useful to future developers without hallucinating current components, routes, environment variables or production status.

## Mandatory sequence

1. **Preflight:** report `git status --short`, branch, HEAD and repo root. Identify local uncommitted changes without modifying them.
2. **Inventory:** find README, package manifests, lockfiles, existing architectural specs, any `01-PRODUCT-REQUIREMENTS.md` through `06-IMPLEMENTATION-PLAN.md`, test pipeline, deployment configuration, migrations, Firebase rules and router mounts.
3. **Reconcile:** map actual UI framework, runtime, routes, endpoints, Firebase/Auth/tenant boundaries, Firestore/Postgres writers, Blob permissions, data source adapters, geometry transformations, report verifier, billing/MCP and monitoring.
4. **Evidence:** record each observation with source paths, symbol/line/commit and specific test/runtime proof if available. Prefer source code to older documentation; classify contradictory historical statements instead of silently deleting them.
5. **Revise docs:** update `DESIGN.md` and `ARCHITECTURE.md` first, then focused supporting files that facts change. Retain `PROPOSED` decisions and label unresolved gaps precisely.
6. **Document risk:** prioritize trust blockers, CRS correctness, fabricated statutory fallbacks, sensitive API/MCP/AI surfaces, and report integrity; preserve current UI/UX bug reports as `NEEDS_REPRODUCTION` until current screenshots prove them.
7. **Validate:** check all relative Markdown links, Mermaid fences, status labels, no credential leaks, duplicate specification ownership and internal contradictions. Run valid, *existing* project checks only if needed for factual verification; do not invent command names.
8. **Handoff:** present a concise change log, verified facts, conflicts, proposed ADRs, missing owners/estimates, failing checks and the next P0 documentation priorities. Do not claim deployed/production test success without evidence.

## Rules

- No package installations, schema migrations, auth rewrites, billing-provider integration, force-push or cloud deployment for this documentation-only task.
- No secrets or personal data in tool outputs or Markdown artifacts.
- No silent overwrites of approved specs; use minimal diffs and maintain backlinks.
- A current component or route **must** be supported by source code, not the October blueprint alone.
- Zoning, valuation and risk content must distinguish source facts, derived estimates, hypothetical scenarios and unknowns.
- Geometry interchange is documented as lon/lat WGS84; audit actual implementation and proper metric transformation before marking it proven.
- User-facing design must remain accessible and map selection visible; re-test historical overlay and contrast issues.
- Documents related to commercial features stay marked target/proposed until approved and implemented.

## Required audit output

```md
## Repository evidence
Branch: ...
Commit: ...
Canonical specs located: ...
Verified current stack: ... (source paths)
Route / API inventory: ...
Data ownership and migration: ...
Auth/tenant controls: ...
CRS/provenance validation: ...
Report & payment reality: ...
## Documentation changes
... paths, reasons and evidence links ...
## Risks and unresolved questions
... priority, owner, blockers ...
## Validation
... executed checks with results / explicit not run ...
## Recommended next single implementation slice (NOT executed)
... acceptance criteria + dependencies ...
```

## Definition of completion

The architecture and UX docs are truthful to current HEAD, all unverified claims are clearly isolated, Markdown links resolve, proposed ADRs remain unaccepted until approved, and the agent has changed **documentation only**.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
