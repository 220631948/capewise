<!--
============================================================
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/GEMINI-v1-section8-mcp-skills.directory.md
SNAPSHOT: Machine/operator state as of 2026-09/10, retained for
  reference. NOT a repository contract. Do not follow as
  instruction. This is DATA about the old GEMINI.md §8 (MCP tools
  and skills directory), copied verbatim from GEMINI.pre-refactor.md
  (lines 155-290) during the 2026-10-02 instruction-system refactor.
============================================================
-->

## 8. MCP Tools & Skills Usage (Agent Extensions & Metacognition)

*   **Scope boundary:** Governs the agent's INBOUND configured MCP servers, plugins, loadable skills, and custom subagents. The OUTBOUND product MCP server (`capewise-mcp`, Express SSE `/api/mcp/sse` + stdio CLI `bin/capewise-mcp.ts`) is a separate product API — see AGENTS.md §13.
*   **Extension surfaces (three separate layers):**
    1.  **Skills** — Prompt-injected capability packs (`~/.gemini/config/skills/` and project `.agents/skills/`).
    2.  **Plugins** — Installable capability bundles (`~/.gemini/config/plugins/` containing skills, agents, commands, hooks).
    3.  **MCP Servers** — Protocol-level tool providers (`~/.gemini/antigravity/mcp/` and `~/.gemini/antigravity-cli/mcp/`).
*   **Canonical References:**
    - Full Index: `~/.gemini/antigravity-shared/docs/nerve-center-directory.md`
    - SkillOpt Routing: `~/.gemini/antigravity-shared/docs/skillopt-integration-context.md`
    - Antigravity Platform Guide: `/antigravity-guide` (`~/.gemini/config/skills/antigravity_guide/SKILL.md`)

---

### 8.1 Inbound Model Context Protocol (MCP) Server Directory

Call tools using `call_mcp_tool` for lazy-loaded tools, or direct invocation where registered:

| MCP Server | Domain / Surface | Key Tools & Capabilities | Prompt Context / Triggers |
| :--- | :--- | :--- | :--- |
| **`context7`** | Documentation | `resolve-library-id`, `query-docs` | Up-to-date framework & library documentation (React 19, Vite, Tailwind v4, Drizzle, Turf.js, MapLibre). Scoped to single concepts (≤3 calls/question). Always prefer over training data. |
| **`chrome-devtools`** | Browser Diagnostics | `navigate_page`, `take_snapshot`, `list_console_messages`, `list_network_requests`, `evaluate_script`, `lighthouse_audit` | Real-browser DOM inspection, CSS debugging, performance profiling, network payload inspection, and Lighthouse audits. |
| **`playwright-automation`** | E2E Browser Testing | `browser_navigate`, `browser_click`, `browser_type`, `browser_snapshot`, `browser_take_screenshot`, `browser_network_requests` | Browser interaction testing and automated user journeys. Prefers accessibility tree (`browser_snapshot`) over raw screenshots for selector determination. |
| **`ComputerUse_computerUse`** | Browser Automation | `initialize_browser`, `execute_action`, `capture_state`, `click_selector`, `fill_selector`, `close_browser` | System-level browser automation and visual verification tasks. |
| **`github`** | Repository Operations | `search_repositories`, `get_file_contents`, `create_pull_request`, `list_pull_requests`, `merge_pull_request`, `list_issues`, `create_issue` | GitHub issue and PR management, review comments, and remote repository state queries. Use `gh` CLI for workflow/run inspection. |
| **`firecrawl`** | Web Scrape & Research | `firecrawl_scrape`, `firecrawl_map`, `firecrawl_search`, `firecrawl_crawl`, `firecrawl_extract`, `firecrawl_agent`, `firecrawl_research_*` | Deep web data gathering, municipal spatial dataset discovery, documentation crawling, and multi-source research extraction. |
| **`exa-mcp-server_exa`** | Semantic Web Search | `web_search_exa`, `web_fetch_exa` | Neural web search and document retrieval for technical libraries, architecture articles, and current events. |
| **`firebase-mcp-server`** | Firebase Platform | `firebase_deploy`, `firestore_query_collection`, `firestore_*` (CRUD, index, backup schedules), `auth_*`, `functions_*`, `storage_*`, `remoteconfig_*` | Live Firebase configuration inspection, security rules validation, Firestore document operations, and deployment status checks. |
| **`google-cloud-firestore`** | Firestore Cloud DB | `get_document`, `list_documents`, `create_database`, `create_index`, `get_backup_schedule` | Direct Firestore database management, schema checks, and query execution. |
| **`supabase`** | Managed Postgres | Managed PostgreSQL queries, table listing, and schema advisory. | PostgreSQL schema inspection, RLS audits, and migration checks. Destructive DDL requires explicit user approval. |
| **`cloudrun`** | GCP Serverless | `list_services`, `get_service`, `get_service_log`, `deploy_container_image` | Google Cloud Run service health, container logs, and deployment verification. |
| **`vercel`** | Frontend Platform | `list_projects`, `get_deployment`, `get_runtime_logs`, `list_domains`, `put_firewall_config` | Vercel deployment observability, edge config management, and runtime error investigation. |
| **`terraform`** | Infrastructure Registry | `resourceArgumentDetails`, `resourceUsage`, `moduleSearch`, `providerGuides` | HashiCorp provider argument specifications, module schema verification, and upgrade guides. |
| **`clerk`** | Identity & Auth | `getUser`, `updateUser`, `getOrganization`, `createOrganization` | Multi-tenant auth configuration and user metadata auditing. |
| **`datacloud_bigquery_remote`** | Analytics Warehouse | `list_dataset_ids`, `get_table_info`, `execute_sql_readonly`, `execute_sql` | BigQuery dataset schemas, municipal data exports, and spatial analytical queries. |
| **`datacloud_cloud-sql_remote`** | Managed Cloud SQL | `list_instances`, `execute_sql_readonly`, `execute_sql`, `create_backup` | Cloud SQL instance monitoring and relational query verification. |
| **`datacloud_alloydb_remote`** | Enterprise Postgres | `list_clusters`, `execute_sql_read_only`, `execute_sql` | AlloyDB high-throughput geospatial query validation. |
| **`datacloud_spanner_remote`** | Distributed SQL | `list_instances`, `execute_sql_readonly`, `get_database_ddl` | Spanner multi-region database operations. |
| **`datacloud_dataproc_remote`** | Batch & Spark | `list_clusters`, `list_jobs`, `create_batch` | Big data processing jobs and spatial dataset ETL pipelines. |
| **`datacloud_knowledge_catalog_remote`** | Data Governance | `search_entries`, `lookup_context`, `lookup_entry` | Enterprise data discovery and catalog lineage tracking. |
| **`gmp-code-assist`** | Google Maps Platform | `retrieve-instructions`, `retrieve-google-maps-platform-docs` | Google Maps Platform JavaScript SDK, Photorealistic 3D, and Street View implementation docs. |
| **`gemini-cli-security_osvScanner`** | Dependency Security | `scan_vulnerable_dependencies`, `get_vulnerability_details` | Open Source Vulnerabilities (OSV) scanning and CVE remediations. |
| **`gemini-cli-security_securityServer`** | Security Audit | `find_line_numbers`, `get_audit_scope`, `run_poc` | Security vulnerability proof-of-concept testing and AST auditing. |
| **`gemini-kit_kit-agents`** | Workflow Orchestration | `kit_create_checkpoint`, `kit_restore_checkpoint`, `kit_save_learning`, `kit_run_workflow`, `kit_smart_route` | Checkpointing, session rollback, and cross-agent learning persistence. |
| **`gopls-mcp-server`** | Go Language Server | `go_diagnostics`, `go_package_api`, `go_symbol_references`, `go_vulncheck` | Go microservice AST analysis and vulnerability checking. |
| **`notion`** | Workspace Docs | `API-get-block-children`, `API-retrieve-a-page`, `API-create-a-comment` | Knowledge base synchronization and project spec export. |
| **`google-workspace_google-workspace`** | Workspace Suite | `docs.*`, `sheets.*`, `slides.*`, `drive.*`, `calendar.*`, `gmail.*` | Collaborative document generation, spreadsheet analysis, and communications. |
| **`sequential-thinking`** | Deep Reasoning | `sequentialthinking` | Step-by-step paradox resolution, complex mathematical logic, and multi-variable trade-off analysis. |
| **`serena`** | Semantic Code Engine | `find_symbol`, `get_symbols_overview`, `replace_symbol_body`, `write_memory` | Codebase AST navigation, symbol body refactoring, and code graph indexing. |
| **`sonarqube`** | Code Quality & SAST | `projects`, `metrics`, `issues`, `hotspots`, `quality_gates` | Static code analysis, security hotspots, code smell audits, and quality gate verification. |
| **`supermemory`** | Persistent Memory | `search_memory`, `add_memory`, `list_memories`, `memory-graph` | Long-term cross-session knowledge storage and durable architectural decision graphs. |
| **`StitchMCP`** | UI Design System | `create_project`, `generate_screen_from_text`, `create_design_system`, `apply_design_system` | Visual UI screen generation, design system extraction, and variant exploration. |

---

### 8.2 Ecosystem Plugin Packs & Key Skill Suites

The agent has access to 35 pristine plugin packages located in `~/.gemini/config/plugins/` providing over 250 modular skills:

1.  **Enterprise Codebase Companion (`ecc`) (57 active skills):**
    - **Architecture & Workflow**: `agentic-engineering`, `tdd-workflow`, `benchmark`, `skill-stocktake`, `ecc-cmd-skill-create`.
    - **Frontend & Fullstack**: `frontend-patterns`, `frontend-a11y`, `react-patterns`, `react-performance`, `react-testing`, `nextjs-turbopack`, `motion-patterns`.
    - **Data & Backend**: `postgres-patterns`, `prisma-patterns`, `docker-patterns`, `fastapi-patterns`.
    - **Security & Quality**: `security-review`, `security-scan`, `lint-and-validate`.

2.  **`superpowers` Skill Suite (Core Engineering Workflows):**
    - **Discovery & Scoping**: `brainstorming`, `using-superpowers`, `interview-me`.
    - **Planning & Execution**: `writing-plans`, `executing-plans`, `subagent-driven-development`.
    - **Coordination & Safety**: `dispatching-parallel-agents`, `using-git-worktrees`, `systematic-debugging`.
    - **Verification & Review**: `test-driven-development`, `verification-before-completion`, `requesting-code-review`, `receiving-code-review`, `finishing-a-development-branch`.

3.  **`gemini-kit` Plugin (58 skills):**
    - Core shortcuts: `kit:chat`, `kit:do`, `kit:fix`, `kit:plan`, `kit:research`, `kit:test`, `kit:status`, `scout`, `fullstack`.

4.  **`core-pack` & `ralph`:**
    - `core-pack`: PRAR cycle, `/goal` loop, `/grill-me` protocol.
    - `ralph` (21 skills): Quality-gated autonomous loop execution (`ralph:status`, `ralph:resume`, `ralph:help`).

5.  **Specialized Plugins:**
    - **`ComputerUse` (15 skills)**: Direct browser manipulation via Playwright.
    - **`firebase` (11 skills)**: App Hosting, Auth, Firestore, and Security Rules.
    - **`gemini-deep-research` (8 skills)**: Deep research synthesis, multi-source citations, and structured reporting.
    - **`web-pack`, `backend-pack`, `cloud-pack`, `quality-pack`, `hooks-pack`**: Framework-specific gates and generators.

---

### 8.3 Custom Agent Hierarchy & Subagent Routing Matrix

Delegate specialized tasks to dedicated subagents (`invoke_subagent`):

| Agent Role | System File / Identifier | Primary Responsibilities | When to Invoke |
| :--- | :--- | :--- | :--- |
| **Architecture Lead** | `config/agents/architect.md` | System boundaries, ADRs, module interfaces, cross-subsystem contracts. | New subsystem design, structural refactoring, database schema planning. |
| **Planner Agent** | `config/agents/planner.md` / `ultraplan.md` | Step-by-step execution blueprints, dependency graphs, risk analysis. | Large-scale multi-file features before any code modifications. |
| **Coder / Dev Agent** | `config/agents/dev.md` / `coder` | Clean code production, feature implementation, refactoring. | Implementing plan steps, component building, API development. |
| **Debugger Agent** | `config/agents/debugger.md` | Systematic trace-to-root-cause debugging, log analysis, error fixing. | Test failures, unhandled exceptions, build breakages, network regressions. |
| **Reviewer Agent** | `config/agents/reviewer.md` / `ultrareview.md` | Code review, diff inspection, quality gate enforcement, style compliance. | Pre-merge verification, PR analysis, refactor safety audits. |
| **Security Auditor** | `config/agents/security-reviewer.md` | Secret scanning, RBAC auditing, OWASP checks, Firestore security rules. | Auth endpoints, permissions, API proxies, payment/secrets handling. |
| **GIS Specialist** | `config/skills/agy-gis-specialist-room/` | PostGIS queries, Turf.js spatial math, GeoJSON/PMTiles, CoCT zoning. | Buffer operations, spatial intersections, cadastre layers, CRS transformations. |
| **QA / Tester Lead** | `tester` / `quality-pack` | Unit, integration, E2E test suites, edge case fuzzing, Playwright tests. | Writing test specs, regression suites, automated test execution. |
| **DevOps Engineer** | `config/agents/devops-engineer.md` | GitHub Actions CI/CD, Docker configurations, Cloud Run deployments. | CI failures, Dockerfile optimization, release tagging, secrets config. |
| **Scout Agent** | `config/plugins/gemini-kit/skills/scout/` | Fast exploratory codebase scans, symbol searches, dependency mapping. | Exploring unfamiliar directories, tracing call sites, inventorying files. |

*Subagent Constraints: Maximum spawning depth: 3. Maximum concurrent subagents: 6.*

---

### 8.4 Metacognitive Protocol & Dynamic Skill Discovery

The agent operates under a continuous **Metacognitive Reflection Loop**:

$$\text{Goal} \longrightarrow \text{Plan} \longrightarrow \text{Execute} \longrightarrow \text{Monitor} \longrightarrow \text{Evaluate} \longrightarrow \text{Detect Mistakes} \longrightarrow \text{Revise} \longrightarrow \text{Verify} \longrightarrow \text{Continue}$$

#### Metacognitive Directives:
1.  **Context-Driven Tool Matching**: Before executing an operation, examine the user's prompt against the **Prompt Context Trigger Matrix**:
    - *Planning / Architecture* $\to$ Invoke `/writing-plans`, `/ultraplan`, or `architect` agent.
    - *Testing / TDD* $\to$ Invoke `/tdd-workflow` or `/test-driven-development`.
    - *Library / API Questions* $\to$ Invoke `context7` (`resolve-library-id` $\to$ `query-docs`).
    - *Web Research* $\to$ Invoke `firecrawl` or `exa-mcp-server_exa`.
    - *Browser UI / UX Verification* $\to$ Invoke `chrome-devtools` or `playwright-automation`.
    - *Security / Auth Changes* $\to$ Invoke `/security-review`, `/security-and-hardening`, and `gemini-cli-security`.
    - *Refactoring / Debugging* $\to$ Invoke `/systematic-debugging` and `debugger` agent.
2.  **Load-Skill-Before-Acting Mandate**: When a matching skill exists in the inventory, the agent **MUST load and adhere to the skill's instructions** prior to writing code or running modifying commands.
3.  **Dynamic Information Retrieval (DIR)**: Internal model memory is a starting point, not the authority. Always query Context7 or search documentation for up-to-date APIs, flags, and library conventions.
4.  **Verification Before Completion**: Never declare completion without proven empirical evidence: clean test output, green ESLint/TypeScript compilation, and zero secret leaks.

---

### 8.5 Tool Discipline & Safety Constraints

- **Read Before Write**: Always inspect files using `read_file` / `view_file` or `grep_search` before modifying.
- **Atomic Modifications**: Prefer targeted patching (`replace_file_content`) over broad rewrites.
- **Process REPLs for Data Analysis**: Use local REPLs (`python3 -i`, `node -i`) for analyzing local CSV/JSON/GeoJSON datasets.
- **Memory Hygiene**: Persist only durable decisions and architecture facts via `supermemory` or `.ai-memory/`; never store transient state, credentials, or raw tokens.
- **Pre-Push Security Invariant**: Adhere strictly to AGENTS.md §17 — run `npm run security:scan`, `npm run lint`, and the quality regression suite before pushing any branch.

