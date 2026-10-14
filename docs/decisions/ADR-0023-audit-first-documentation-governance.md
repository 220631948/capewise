<!--
FILE: docs/decisions/ADR-0023-audit-first-documentation-governance.md
PURPOSE: Candidate ADR establishing audit-first documentation governance and single source of truth.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Candidate Architecture Decision Record)
-->

# ADR-0023: Audit-First Documentation Governance & Single Source of Truth

- **Status:** Proposed (Gate 2 Pending)
- **Decision date:** 2026-10-14
- **Owners:** Lead AI Agent, Documentation Lead
- **Related issues/specs:** `CONFLICT-016`, `DOCUMENTATION_MAP.md`, `AGENT_DOCUMENTATION_RULES.md`
- **Evidence:** `docs/DOCUMENTATION_MAP.md`, `docs/planning/00-PLANNING-INDEX.md`, `package.json` (`docs:links`, `docs:specs`)

## Context

The expansion of CapeWise to include PermitWise introduced 40 external seed briefs (`PermitWise_Founder_Pack_v2` and `Expansion`). An unstructured integration approach would simply copy these files into a new `docs/permitwise/` directory or maintain an independent 100-epic backlog and sprint schedule.

This would create a severe documentation governance failure:
1. Two competing backlogs (`docs/planning/05-PRODUCT-BACKLOG.md` vs `docs/permitwise/30_Product_Backlog_100_Epics.md`), leading to uncoordinated work and contradictory priorities.
2. Contradictory architectural statements (e.g. CapeWise's Express monolith vs PermitWise's microservices proposal).
3. Automated link checkers (`verify-doc-links.mjs`) and specification linters (`verify-specification-suite.mjs`) would fail due to dangling references, unformatted IDs, and unverified assumptions.

Confirmed Decision #12 mandates: **"Audit-first documentation governance ADR pending: inspect existing hierarchy, traceability and validation before introducing any competing source of truth."**

## Decision drivers

1. **Zero Duplicate Truth:** Every product requirement, feature specification, architecture decision, and backlog item must exist in exactly one authoritative location.
2. **Automated Continuous Verification:** All markdown documents must pass automated relative link validation (`npm run docs:links`) and specification ID checks (`npm run docs:specs`).
3. **Traceability:** High-level product goals must trace cleanly down to functional requirements, feature specs, backlog items (`PBI-nnn`), and test suites.
4. **Honest Status Discipline:** Every document must distinguish observed codebase reality (`VERIFIED`), approved policy (`USER DECISION`), engineering proposals (`PROPOSED`), and open questions (`OPEN`).

## Considered options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A: Standalone `docs/permitwise/` Silo** | Keeps all incoming founder pack files together in one folder. | Creates a competing source of truth; duplicates backlogs and design systems; rots quickly as main repo evolves; breaks repository documentation map. | REJECTED: Violates AGENTS.md §19 and DOCUMENTATION_MAP.md. |
| **B: External Wiki / Notion** | Easy for non-technical stakeholders to edit. | Completely disconnected from Git version control; impossible to enforce CI gating; cannot track code diffs; leaks secrets. | REJECTED: Breaks engineering workflow and CI safety. |
| **C: Integrated Canonical Updates in Existing CapeWise Tree (Recommended)** | Single unified documentation map; 100% CI linting and link integrity; seamless traceability across all domains; zero duplicate backlogs. | Requires rigorous initial mapping and classification of all 40 incoming seed briefs. | **PROPOSED**: The only sustainable, professional engineering standard. |

## Decision

Adopt **Option C**: Integrate all PermitWise planning materials directly into CapeWise's established documentation hierarchy:
1. **Architecture Decisions:** Stored in `docs/decisions/` as candidate ADRs (`ADR-0017` through `ADR-0025`), referenced by full path in `docs/DOCUMENTATION_MAP.md`.
2. **Feature Specifications:** Stored in `docs/features/permitwise/` using the Level A 37-section specification standard (`FEAT-PERM-001` through `FEAT-PERM-004`).
3. **Master Planning Suite:** Integrated directly into the 16-document planning suite (`docs/planning/`):
   - Features cataloged in `03-FEATURE-PORTFOLIO.md` under **Domain 13: Permitting & Land Use Feasibility**.
   - Backlog items unified into `05-PRODUCT-BACKLOG.md` as `PBI-026` through `PBI-035`.
   - Technical enablers added to `06-TECHNICAL-ENABLER-BACKLOG.md` as `ENAB-019` through `ENAB-022`.
   - Research spikes added to `07-RESEARCH-VALIDATION-BACKLOG.md` as `RES-021` through `RES-024`.
   - Delivery milestones sequenced in `10-DELIVERY-WAVES.md` across Waves 3–5.
4. **Seed Archive:** The original 40 seed briefs are preserved for historical provenance in `docs/archive/seed-materials/permitwise-founder-pack/` with a descriptive `README.md` clarifying their status as unvalidated conceptual inputs.

## Invariants / security implications

- **No Absolute Local Links:** All markdown links must use valid relative paths (e.g. `[Map](../../src/pages/app/MapPage.tsx)`), never hardcoded machine paths (`file:///home/mr/...`).
- **Gating on CI:** PRs introducing broken relative links or orphan feature IDs are blocked automatically by `scripts/qa/verify-doc-links.mjs`.

## Rollout and rollback

- **Rollout:** Immediate execution under Gate 1 approval.
- **Rollback:** Revert Git commit containing documentation additions if link validation fails.

## Verification

- `node scripts/qa/verify-doc-links.mjs` exits with 0 broken active links.
- `node scripts/qa/verify-specification-suite.mjs` verifies that all new `FEAT-PERM-*` and `PBI-*` IDs are properly declared and cross-referenced.

## Consequences and follow-up

- **Positive:** Pristine, professional repository state; seamless handover between developers and AI agents; complete traceability.
- **Follow-up:** Update `docs/DOCUMENTATION_MAP.md` and `docs/planning/00-PLANNING-INDEX.md`.
