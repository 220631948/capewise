# Master Phase Registry — CapeWise Antigravity 2.0 QA Orchestrator

| PHASE_ID | PHASE_NAME | OBJECTIVE | ASK_GATE | ARTIFACT | OWNER | STATUS | GATE_RESULT | NEXT_PHASE |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **0** | **Bootstrap** | Verify environment, dev server, credentials, git baseline | Cleared | `01-bootstrap.md` | Principal QA Orchestrator | `IN_PROGRESS` | `PENDING` | `PHASE 1` |
| **1** | **Resource Discovery** | Inventory actual tools, MCP servers, subagents, skills | Cleared | `02-resource-discovery.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 2` |
| **2** | **Repository Discovery** | Map route inventory, guards, layouts, Firebase/GIS modules | Cleared | `03-repository-discovery.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 3` |
| **3** | **Browser Auth Baseline** | Authenticate via real UI with dev credentials, verify claims | Required | `04-browser-auth-baseline.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 4` |
| **4** | **`/app/map` Baseline** | Capture full screenshot, DOM, console, network, WebGL, GIS | Required | `05-map-baseline.md` / `pages/app-map.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 5` |
| **5** | **Lighthouse 100** | Audit Performance, A11y, Best Practices, SEO & remediate | Required | `06-lighthouse-performance.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 6` |
| **6** | **DevTools Forensics** | Analyze console, network 4xx/5xx, DOM/CSS layout, WebGL | Required | `07-devtools-forensics.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 7` |
| **7** | **Security & Firebase** | Verify multi-tenant isolation, security rules, RBAC, persistence | Required | `08-security-firebase.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 8` |
| **8** | **GIS & Spatial Validation**| Validate EPSG:4326/3857, CoCT municipal rates, vector tiles | Required | `09-gis-validation.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 9` |
| **9** | **UX & Accessibility** | Audit WCAG 2.1 AA, keyboard focus rings, layout responsiveness | Required | `10-ux-a11y.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 10` |
| **10** | **Modern Web Platform** | Optimize React renders, container queries, CSS variables | Required | `11-modern-web.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 11` |
| **11** | **Root Cause Reconciliation** | Reconcile all findings and formulate minimal patches | Required | `12-root-cause.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 12` |
| **12** | **Implementation Plan** | Formulate ordered, risk-aware remediation plan | Required | `13-implementation-plan.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 13` |
| **13** | **Remediation** | Execute surgical token-compliant patches with doc headers | Required | `14-remediation-log.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 14` |
| **14** | **Verification** | Replay original defects and verify automated test suite | Required | `15-verification.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 15` |
| **15** | **Page Quality Gate** | Evaluate `/app/map` against pass criteria | Required | `16-page-gate.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PHASE 16` |
| **16** | **Next Page Navigation** | Follow real sidebar navigation to the next route in inventory | Required | `17-navigation-ledger.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `PAGE LOOP` |
| **17** | **Final Report** | Deliver comprehensive independent audit report | Required | `18-final-report.md` | Principal QA Orchestrator | `NOT_STARTED` | `PENDING` | `COMPLETE` |
