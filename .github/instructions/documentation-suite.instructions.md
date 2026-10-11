---
description: "CapeWise documentation, evidence and agent-governance routing"
applyTo: "docs/**/*.md,README.md,CHANGELOG.md,DESIGN.md,ARCHITECTURE.md,CONTRIBUTING.md,AGENTS.md,CLAUDE.md,GEMINI.md"
---

<!--
FILE: .github/instructions/documentation-suite.instructions.md
PURPOSE: Compress canonical AGENTS.md §19 for documentation edits without creating another authority hierarchy.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Corrected implementation/intended-behavior precedence and workflow-state classification.
-->

Read [AGENTS.md](../../AGENTS.md) (§2, §18, §19), [documentation navigation](../../docs/README.md), and [document governance](../../docs/AGENT_DOCUMENTATION_RULES.md).

## Mandatory Reading Order
- Core: `README.md`, `DESIGN.md`, `ARCHITECTURE.md`, `docs/REQUIREMENTS.md`, `docs/PRODUCT.md`
- Engineering: `docs/API_CONTRACTS.md`, `docs/DATA_MODEL.md`, `docs/SECURITY.md`, `docs/TESTING.md`, `docs/DEPLOYMENT.md`, `docs/GIS_DATA_GOVERNANCE.md`
- Planning: `docs/ROADMAP.md`, `docs/BACKLOG.md`, `docs/IMPLEMENTATION_HANDOFF.md`, `docs/REPOSITORY_AUDIT.md`, `docs/decisions/`, `docs/features/`

## Source-of-Truth & Workflow Rules
1. Inspect actual working-tree source code and configuration to determine current implementation behavior.
2. Current source code establishes what is implemented; approved ADRs establish intended architectural constraints.
3. Requirements and specifications describe expected behavior, not necessarily existing functionality.
4. Classify findings as CURRENT, PARTIAL, PLANNED, PROPOSED, BLOCKED, or RESEARCH_REQUIRED.
5. Produce a scoped implementation plan with dependencies, risks, and acceptance criteria.
6. Default to **PLAN / READ-ONLY MODE** unless implementation is explicitly authorized.

## Non-Negotiable Constraints
- Server-enforced tenant isolation; never treat UI-only restrictions as security controls.
- Strict EPSG:4326 `[longitude, latitude]` ordering at defined GIS interchange boundaries.
- Never invent statutory zoning, valuation, parcel, or other official evidence.
- Preserve evidence provenance, source timestamps, uncertainty, and statutory limitations.
- Zero client secrets (`VITE_` prefix forbidden for secrets); never expose credentials in docs or code.
- Report contradictions rather than silently choosing an interpretation.

This is a compressed adapter; canonical `AGENTS.md` decides on conflict. Existing scoped instruction adapters apply to their respective paths.
