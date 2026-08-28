# Interview & Strategic Decisions — 2026-08-27T17:39:20+02:00

## Phase 0 Interview Decisions (Authoritative)
1. **Scope & Sequence**: Full baseline re-verification starting at `/app/map`, then sweeping through queued routes (`/app/areas/:areaId`, `/app/tenant-dashboard`, `/app/team`, `/app/admin-dashboard`, `/app/admin-tenants`).
2. **Quality Targets**: Strict 100/100/100/100 across all 4 categories (Performance, Accessibility, Best Practices, SEO) on every route.
3. **Workflow Model**: Hybrid OmA team architecture (`oma-planner` for decomposition, specialized read-only subagents for forensics, `oma-verifier` for gates).
4. **Autonomous Remediation**: Full autonomous remediation across all layers including shared services, routing, and Firebase rules.

## Operating Constraints
- EPSG Invariants: EPSG:4326 for interchange/db, EPSG:3857 for viewport render.
- Design System: `src/index.css` `@theme` (primary-500 `#0e98d9`, surface-* only, state-*, fynbos-*).
- Mandatory File Headers: Full skeleton header block on every file edit/create.
- Zero unused imports / strict ESLint compliance.
