<!--
FILE: CONTRIBUTING.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Contributing to CapeWise Documentation

> Applies to the documentation package. Repository governance and coding commands require confirmation against CapeWise's actual project rules.

## Change workflow

1. Start from a clean, reviewed branch and record the base commit.
2. Classify the change: `verified current behavior`, `proposal`, `risk/defect`, `decision`, `retired historical behavior`.
3. Check [docs/README.md](docs/README.md), [requirements](docs/REQUIREMENTS.md) and the associated [backlog](docs/BACKLOG.md) before editing.
4. Make one coherent change; update affected design, architecture, security, API/data, test and operational files together when boundaries change.
5. Every factual implementation claim needs repository path/commit or a dated reference with confidence tier.
6. Add an ADR for irreversible, expensive or security-affecting choices; approval precedes changing a proposed ADR to `Accepted`.
7. Validate Markdown relative links and Mermaid diagrams; confirm no credentials, owner PII, illegal dataset redistribution or copyrighted book content were included.
8. Seek a reviewer for scope/architecture changes; ensure automated checks actually configured in repository pass.

## Documentation PR description

```md
## Why
What problem is being clarified, fixed, or scoped?
## What changed
Files and summary.
## Evidence
Source paths, commit, test / screenshot evidence; list unverified claims.
## Status
CURRENT / PARTIAL / PLANNED / PROPOSED / RESEARCH_REQUIRED.
## Risk / rollback
Tenant, official source, CRS, privacy, deployment, commerce and compatibility impact.
## Approval
Owner(s) of any new architecture or commercial decision.
```

**Do not:** invent route names, treat UX mockups as production, copy external book diagrams verbatim, commit secret configuration, skip source licensing analysis for paid outputs, or change payment/data authority without a transition plan.
