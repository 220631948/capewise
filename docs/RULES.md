<!--
FILE: docs/RULES.md
PURPOSE: Canonical engineering and agent operating rules summary.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES: Created as part of autonomous documentation consolidation.
-->

# CapeWise Engineering Rules

## Core Principles
- **Evidence-based**: Verify in code before claiming functionality exists
- **Tenant isolation**: Non-negotiable security boundary
- **Smallest correct change**: Prefer minimal fixes over large refactors
- **Documentation sync**: Update docs when behavior/contracts change

## Code Standards
- TypeScript strict mode
- File headers required on source files (`.ts`, `.tsx`, `.js`, `.jsx`)
- Follow existing patterns in codebase
- No `any` without justification

## Git & Safety
- Never commit to trunk directly
- Work on feature branches
- Run gates before pushing (lint, typecheck, build, tests)
- Never commit secrets or credentials

## GIS Rules
- Use EPSG:4326 `[longitude, latitude]` for coordinates
- Never hardcode municipal rates - use canonical functions
- Validate geometries and projections

See `AGENTS.md` for full canonical rules.
