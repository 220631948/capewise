# Todo Ledger — Phase-Gated WebGIS Audit

## Phase 0: Bootstrap & Environment Initialization
- [x] Conduct Interview & Ask-Gate for scope, quality targets, workflow, and autonomy
- [x] Initialize session memory (`.ai-memory/orchestrator__phase-gated-webgis-audit__2026-08-27_17-39-20/`)
- [ ] Initialize Phase Registry and Bootstrap Artifacts
- [ ] Launch local server (`npm run dev` / `tsx server.ts` on port 3000) and verify health

## Phase 1: Dynamic Resource Discovery
- [ ] Catalog available MCP tools (Chrome DevTools, Playwright, Firebase, Cloud SQL, BigQuery)
- [ ] Catalog available Subagents & specialized skills

## Phase 2: Application Architecture & Baseline
- [ ] Map router paths, auth providers, tenant contexts, and GIS dependencies
- [ ] Establish authenticated browser session (SuperAdmin / TenantAdmin / StandardUser)

## Phase 4+: Page-by-Page Audit & Remediation
- [ ] Step 1: `/app/map` Baseline Re-verification (Lighthouse 100/100/100/100, A11y, GIS)
- [ ] Step 2: `/app/areas/:areaId`
- [ ] Step 3: `/app/tenant-dashboard`
- [ ] Step 4: `/app/team`
- [ ] Step 5: `/app/admin-dashboard`
- [ ] Step 6: `/app/admin-tenants`
- [ ] Step 7: Remaining admin and core GIS routes
