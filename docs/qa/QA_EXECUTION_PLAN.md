<!--
FILE: docs/qa/QA_EXECUTION_PLAN.md
PURPOSE: QA audit, test report, or quality-evidence document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# QA Execution Plan: Multi-Agent Continuous Quality Engineering

**Target Environment:**
- Primary Live: `https://capewise-fd-dev.web.app` (Firebase Hosting) + `https://capewise-fd-dev-api.azurewebsites.net` (Azure App Service)
- Local E2E Mirror: `http://localhost:3000` (Node server + Vite SPA)

---

## 1. Specialist Workstream Assignment (Swarm Architecture)

| Workstream | Subagent Persona | Target Scope | Output Deliverable |
|---|---|---|---|
| **Stream A** | Public, Auth & SEO Specialist | Landing, Sign-In, Sign-Up, Register Tenant, Sources Catalog, Verify Digital Seal | `docs/qa/evidence/stream-a-public-auth-seo.md` |
| **Stream B** | Dashboards, Portals & Workflows | Dashboard, Tenant Dashboard, Analytics, Projects, Deals, Tasks, Profile, Bookmarks | `docs/qa/evidence/stream-b-portals-workflows.md` |
| **Stream C** | GIS, 2D/3D & Spatial Performance | MapPage (MapCanvas, MapSearch, MapTools, MapStatus zones), Map3DPage, WebGL lifecycle | `docs/qa/evidence/stream-c-gis-mapping-perf.md` |
| **Stream D** | Property Intel & Planning Studios | ParcelDetailPage, AreaIndex, AreaDetail, PlanningPage (11 studios), Heritage, Appeals | `docs/qa/evidence/stream-d-property-planning.md` |
| **Stream E** | Security, RBAC & Multi-Tenancy | Super Admin Suite, Tenant Admin Suite, Impersonation Logs, Tenant Confinement, RLS | `docs/qa/AUTH_RBAC_AUDIT.md` |
| **Stream F** | A11y, Design System & Mobile UX | WCAG 2.2 AA audit across `src/components/ui/`, responsive breakpoints (390px, 768px, 1280px) | `docs/qa/ACCESSIBILITY_AUDIT.md` |

---

## 2. Execution Protocol & Safety Gates
1. **Evidence-First:** Every finding must cite file+line, reproduction steps, console/network telemetry, and screenshot.
2. **Zero Plaintext Credentials:** Authenticated sessions use ephemeral environment parameters.
3. **Continuous Interview Loop:** Non-trivial architecture, spatial caching, performance degradation, and tenancy boundary decisions are escalated via `ask_question`.
4. **Autonomous Action:** Safe discovery, test runs, and audit documentation updates proceed continuously.
