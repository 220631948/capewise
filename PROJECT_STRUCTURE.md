<!--
FILE: PROJECT_STRUCTURE.md
PURPOSE: Complete navigable inventory of the CapeWise repository generated from the actual tracked file list.
LAST-VERIFIED: 2026-10-12
CHANGE NOTES:
  - 2026-10-12: created from `git ls-files` at cf12e13 (2,214 tracked files); per-directory tables with counts, key files, entry points, governance owners, generated/archived/deprecated split, exclusions.
-->

# PROJECT_STRUCTURE.md — CapeWise Repository Inventory

> Generated from the actual repository (`git ls-files`), not from assumptions. Unverified purposes are labelled **(UNVERIFIED)** rather than invented.

## Inventory metadata

| Item | Value |
|---|---|
| Inventory date | 2026-10-12 (SAST, Africa/Johannesburg) |
| Git revision | `cf12e13` (short), trunk `origin/master` |
| Tracked files | 2,214 (`git ls-files \| wc -l`) |
| Scope | All tracked files: source, docs, tests, scripts, infra, config |
| Excluded | `node_modules/`, `dist*/`, build caches, binaries, gitignored session state (`.ai-memory/`, `.agents/*` local state) — summarized in §8, not enumerated |
| Secrets policy | No secrets or file contents from `.env`, credentials, keys, tokens, or private data are printed. Sensitive files appear as redacted metadata only |
| Limitation | Directory counts come from `git ls-files`; per-file purposes derive from paths, imports, config, and docs headers. Rows marked **(UNVERIFIED)** are inferred from naming only |

## 1. Project overview and major components

CapeWise is a multi-tenant urban property intelligence and WebGIS platform for Cape Town and the Western Cape. One React 19 + Vite 8 + Tailwind v4 + MapLibre GL SPA plus an Express 5 API (`server.ts`), a separate Firebase Functions package (`functions/`), Firestore + PostgreSQL (Drizzle) data layer, and a framework-free agent engine (`src/agent-core/`).

| Component | Location | Purpose |
|---|---|---|
| Web SPA + API host | [`server.ts`](server.ts), [`src/main.tsx`](src/main.tsx), [`src/App.tsx`](src/App.tsx) | Single Express process; Vite middleware in dev, bundled `dist/server.cjs` in prod |
| Agent engine | [`src/agent-core/`](src/agent-core) | Framework-free `createEngine` + 15-tool registry, `POST /api/agent/run`, SSE stream |
| UI pages | [`src/pages/`](src/pages) | Public landing/auth + authenticated `app/` workstation (≈49 files) |
| Map workstation | [`src/components/map/`](src/components/map) (71 files) | MapLibre layers, drawers, 3D, composition |
| Services | [`src/services/`](src/services) (81 files) | Valuation, evidence, reports, geospatial providers, planning |
| Data layer | [`src/db/`](src/db), Firestore rules | Drizzle PostgreSQL pool (`SQL_*` env), `firestore.rules`, `storage.rules` |
| Cloud functions | [`functions/`](functions) | Separate npm package, `nodejs24` runtime |
| Task governance | [`docs/planning/`](docs/planning) | 16-document planning system + `AGENT_TASK_PROTOCOL.md` |
| Quality gates | [`scripts/qa/`](scripts/qa), [`scripts/quality/`](scripts/quality) | Link/script/governance/compliance/security scanners |
| E2E verification | [`e2e-verification/`](e2e-verification) | Playwright specs (only E2E location in repo) |

## 2. Architecture and module navigation — key entry points

| Entry point | Type | Purpose and relationships |
|---|---|---|
| [`server.ts`](server.ts) | TS server | Express 5 app: `/api/*` routes, `/api/proxy` allowlist, `/api/gemini` proxy, `/api/agent/*`, health probe `/api/health`; mounts Vite middleware in dev |
| [`src/main.tsx`](src/main.tsx) | TS entry | React bootstrap; installs `src/utils/apiConfig.ts` interceptor routing `/api/*` to `VITE_API_BASE_URL` |
| [`src/App.tsx`](src/App.tsx) | TSX routes | Route-level lazy loading; public vs authenticated shells |
| [`src/agent-core/index.ts`](src/agent-core/index.ts) | TS engine | `createEngine({ fetch, now, newId, parcelLookup? })` → `{ run(nlQuery, ctx) }`, `MAX_STEPS = 8` |
| [`src/agent-core/tools/registry.ts`](src/agent-core/tools/registry.ts) | TS registry | Canonical 15-tool list (count by construction, not line-count — `createCctFeatureTools()` is spread in) |
| [`src/db/`](src/db) (5 files) | TS data | Drizzle pool from `SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD` (+ admin pair for migrations) |
| [`src/index.css`](src/index.css) | CSS tokens | Single source of truth: Tailwind v4 `@theme`, `primary-500 #0e98d9`, `surface-*` 50–900 |
| [`functions/src/`](functions/src) | TS functions | Firebase Functions package entry (separate manifest) |
| [`bin/capewise-mcp.ts`](bin/capewise-mcp.ts) | TS CLI | Outbound MCP stdio transport (`src/mcp/`) |

## 3. Root files (complete — 35 tracked)

| Path | Type | Purpose |
|---|---|---|
| `AGENTS.md` | md governance | Canonical universal agent policy (§§1–21); decides all conflicts |
| `GEMINI.md` | md adapter | Thin Gemini/Antigravity routing adapter; compress-only pointer to `AGENTS.md` |
| `CLAUDE.md` | md adapter | Thin Claude Code adapter + verified npm command surface |
| `.github/copilot-instructions.md` | md adapter | Distilled stable rules; `AGENTS.md` wins on conflict |
| `ARCHITECTURE.md` / `DESIGN.md` / `CONTRIBUTING.md` | md docs | Root suite docs (un-quarantined, `.gitignore`-negated) |
| `README.md` / `CHANGELOG.md` / `HANDOVER.md` / `SECURITY.md` | md docs | Onboarding, history, historical handover claims, security policy |
| `PROJECT_STRUCTURE.md` | md inventory | This file |
| `server.ts` | TS server | Express host (see §2) |
| `package.json` / `package-lock.json` | config | npm-only manifests; scripts own gate truth (`test:quality`, `security:scan`, `docs:links`, `governance:gate`) |
| `vite.config.ts` / `tsconfig.json` / `eslint.config.js` / `eslint.config.ts` | config | Build, types, lint (dual eslint configs — see note) |
| `components.json` | config | shadcn/ui component registry pointer |
| `index.html` | html entry | SPA shell |
| `firebase.json` / `.firebaserc` / `firebase-applet-config.json` / `firebase-blueprint.json` | config | Hosting (`dist/`, SPA fallback, immutable `/assets/*`), project `capewise-fd-dev` |
| `firestore.rules` / `storage.rules` | rules | Tenancy/authorization enforcement; no self-escalation |
| `apphosting.emulator.yaml` | config | App Hosting emulator reference |
| `playwright.config.ts` / `playwright.appmap.config.ts` | config | E2E runners |
| `.gitignore` / `.gitleaks.toml` | config | Ignore rules (blanket `*.md` + negations); secrets scanner |
| `.env.example` | env template | Public variable names only — never real secrets |
| `metadata.json` / `skills-lock.json` | json meta | Provisioning metadata; skills provenance |
| `package-lock.json` | lockfile | Sole lockfile — repo policy is npm only (`pnpm-lock.yaml` was deleted 2026-10-27 as drift; `.github/dependabot.yml` declares no pnpm ecosystem) |

> Note: dual `eslint.config.js` + `eslint.config.ts` at root is an observed duplication (UNVERIFIED which one governs — check `package.json` eslint invocation before editing either).

## 4. `src/` inventory (621 files)

| Directory | Files | Purpose and key files |
|---|---|---|
| `src/agent-core/` | 25 | Engine: `index.ts`, `loop.ts`, `types.ts`, `AGENTS.md` (scoped contract), `governor/`, `planner/`, `tools/` (15 files incl. `registry.ts`, `arcGisQuery.ts`, `osmQuery.ts`, `parcelLookup.ts`, `evidenceCompile.ts`, `taxUdzSimulator.ts`, `stacSentinelNdvi.ts`) |
| `src/backend/` | 7 | Express route handlers under `AGENTS.md` scope; validation, tenant scoping, error contracts |
| `src/components/` | 275 | UI: `map/` (71 — layers, drawers, 3D), `ui/` (47 — tokens, toasts, confirm), `landing/` (19), `property/` (16), `ai/` (7), `admin/` (7), `AGENTS.md` scope |
| `src/pages/` | 49 | Routes: `Landing.tsx`, `SignInPage.tsx`, `SignUpPage.tsx`, `RegisterTenantPage.tsx`, `SourcesPage.tsx`, `SourceDetailPage.tsx`, `app/` (31 — `MapPage.tsx`, `DashboardPage.tsx`, `ParcelDetailPage.tsx`, `PlanningPage.tsx`, `SuperAdmin*.tsx`), `admin/`, `auth/`, `planning/` |
| `src/services/` | 81 | Domain logic: `SpatialComputationService.ts` (statutory rates), `geminiService.ts` (`scrubParcelData`), `reports/`, `planning/`, `billing/`, `analytics/`, `neighborhood/`, `geospatialProviders/` (10), `branding/` |
| `src/hooks/` | 61 | React hooks incl. `useMapSessionPersistence.ts` (1000 ms localStorage debounce) |
| `src/types/` | 31 | Shared TypeScript contracts |
| `src/utils/` | 19 | Helpers incl. `apiConfig.ts` (API-base interceptor) |
| `src/lib/` | 15 | Client libs incl. `firebaseAi.ts` (Firebase AI Logic path) |
| `src/contexts/` + `src/store/` | 10 + 5 | Global state providers and stores |
| `src/sources/` + `src/source_connectors/` | 9 + 1 | Evidence source connectors and registry |
| `src/db/` | 5 | Drizzle pool + schema/migrations config (`SQL_*` env) |
| `src/server/` | 5 | Server-side helpers under scoped `AGENTS.md`; `server.ts` host coverage |
| `src/mcp/` | 2 | Outbound MCP transport under scoped contract |
| `src/data/` / `src/fixtures/` | 4 + 1 | Static datasets and test fixtures |
| `src/config/` / `src/contracts/` / `src/registry/` | 1 + 2 + 2 | App config, interface contracts, registries |
| `src/jobs/` / `src/workers/` / `src/layouts/` | 1 + 2 + 2 | Background jobs, workers, layout shells |
| `src/functions/` | 2 | **(UNVERIFIED)** — in-app function helpers; distinct from root `functions/` package |
| `src/index.css` / `src/main.tsx` / `src/App.tsx` / `src/vite-env.d.ts` | 4 | Token source of truth, bootstrap, routes, Vite types |

## 5. `docs/` inventory (547 files)

| Directory | Files | Purpose and key files |
|---|---|---|
| `docs/planning/` | 17 | Strategic system `00-PLANNING-INDEX.md`–`15-NEXT-WORK-QUEUE.md`, `AGENT_TASK_PROTOCOL.md`, `AGENTS.md` (scoped); `15-NEXT-WORK-QUEUE.md` owns `NOW READY` dispatch |
| `docs/engineering/` | 37 | `ENGINEERING-CHECKLIST.md` (14 baselines), `AI-AGENT-GOVERNANCE.md`, `AI-INSTRUCTIONS-ARCHITECTURE.md`, `INTERACTIVE_DECISION_PROTOCOL.md`, `SECURITY_AND_GIT_GATES.md`, `domains/` (9), `archive/` |
| `docs/features/` | 24 | Level A/B/C specs per domain (`commercial/`, `valuation/`, `planning-zoning/`, `reports-evidence/`, `spatial-analysis/`, `developer-platform/` …) + `COM-01-*`, `REV-01-*` |
| `docs/architecture/` | 24 | Expansion decisions (D2/D11/D18/D19), provenance model |
| `docs/product/` | 81 | `feature-registry.md` (`CW-*` definitions), `features/` (58), commercial blueprint PDFs |
| `docs/decisions/` | 18 | ADRs incl. `ADR-002-spatial-coordinate-contract.md` (Approved); cite by full path, never bare number |
| `docs/ai/` | 11 | `gemini-integration.md` (authoritative AI contract) |
| `docs/specifications/` | 24 | Spec suites + `evidence/` (15) |
| `docs/qa/` | 12 | QA reports and browser-QA records |
| `docs/performance/` | 72 | Audits + `artifacts/` (diagnostics 30, hero-map 11) — measurement evidence beside citing reports |
| `docs/audits/` | 6 | `CURRENT_STATE_AUDIT.md`, `IMPLEMENTATION_VERIFICATION_MATRIX.md`, `DOCUMENTATION_INTEGRATION_REPORT.md` |
| `docs/security/` / `docs/testing/` | 5 / 7 | Security and testing policies |
| `docs/deployment/` / `docs/operations/` | 1 / 5 | Deploy/ops runbooks (supplement `AGENTS.md` §12) |
| `docs/agent/` | 7 | Agent registry incl. `agents/docs-writer.md` (canonical `docs-writer` definition) |
| `docs/superpowers/` | 11 | SDD campaign artifacts (specs/plans/ledgers) |
| `docs/competitive/` / `docs/gis/` / `docs/ui-ux/` / `docs/data/` / `docs/research/` / `docs/plans/` | 13 / 5 / 5 / 2 / 2 / 8 | Competitive notes, GIS governance, landing-transformation records (LPD-004/LPD-005), data notes, research cards, TDD plans |
| `docs/DOCUMENTATION_MAP.md` / `docs/README.md` / `docs/AGENTS.md` | 3 | Source-of-truth router, directory placement, slim-header/link/status contract |
| `docs/archive/` + `docs/engineering/archive/` | 13 + 21 | Historical audits, pre-refactor copies — read-only evidence, never authority |

## 6. Scripts, functions, tests, infra, config

| Path | Type | Purpose |
|---|---|---|
| `scripts/qa/` (25) | mjs/cjs/ts QA | `verify-doc-links.mjs` (link gate), `verify-documented-scripts.mjs` (phantom-script gate), `verify-user-facing-governance-leaks.mjs` (`governance:gate`), `lighthouse-audit.mjs`, `run-map-browser-qa.ts`, a11y/perf probes |
| `scripts/quality/` (3) | sh | `discover-instructions.sh` (canonical §20 chain-walk), `security-gate.sh`, `compliance-check.sh` |
| `scripts/` root + `automation/` + `db/` + `maintenance/` + `examples/` | mixed | Deploy scripts (`deploy-azure.sh`, `deploy-firebase.sh`, `deploy-all.sh`), `poc6-demo.ts` (agent demo smoke), `smoke-test-deployment.ts`, diagnostics, archived `test-*.js` (historical, not a suite) |
| `scripts/archive/` (13) | archived | Historical `test-*.js` and superseded utilities — not runnable gates |
| `functions/` (16) | Firebase pkg | Separate package (`package.json`, `tsconfig.json`, `src/`, `lib/` compiled output — never hand-edit `lib/`, `AGENTS.md` scoped) |
| `e2e-verification/` (6 tracked) | Playwright | Journey/map/landing/planning/verification specs; `qa_artifacts/` is untracked local output |
| `public/` (10) | static | `manifest.json`, `robots.txt`, `sitemap.xml`, `sw.js`, `llms.txt`, vendored MapLibre workers (`.mjs` + maps) |
| `postman/` (0 tracked — worktree only) | API tooling | Present in the worktree but untracked: `collections/`, `environments/`, `flows/`, `specs/`, `sdks/`, `skills/`, `globals/`. The `<API_TASKS>` entry skill `postman/skills/api-engineer/SKILL.md` therefore resolves from the worktree, not from git — verify presence before relying on it |
| `.github/workflows/` (13) | CI YAML | `ci.yml` (validate: eslint + tsc + build + quality regression), `security-scan.yml` (gitleaks), `codeql.yml`, deploy/lighthouse/labeler/pr-title/release/jules workflows |
| `.github/` (other) | governance | `copilot-instructions.md`, `instructions/*.instructions.md` (applyTo-gated adapters), `actions/run-gates/` (unreferenced composite — do not assume it runs), PR/issue templates, `SECURITY.md` |
| `.claude/rules/` (13) | adapter rules | Path-scoped thin mirrors with `paths:` frontmatter; `.claude/skills/` (25) holds symlinks into `.agents/skills/` |
| `qa_artifacts/` + `artifacts/screenshots/` | evidence | Test/QA output dumps — ephemeral evidence, not documentation |
| `.playwright-mcp/` (259) | tool state | **Generated** browser/plumbing state — excluded from review |
| `drizzle.config.ts` | — | Not present in the tracked tree — Drizzle pool is configured in `src/db/` from `SQL_*` env (`AGENTS.md` §9/§12); do not assume a root drizzle config exists |

## 7. Documentation governance and authoritative planning files

| Concern | Authoritative file | Role |
|---|---|---|
| Universal agent policy | `AGENTS.md` | Decides every instruction conflict |
| Task execution gates | `docs/planning/AGENT_TASK_PROTOCOL.md` | Entry → discovery → review → TDD → 5 gates → completion → handoff |
| Eligible work | `docs/planning/15-NEXT-WORK-QUEUE.md` | `NOW READY` only; listing ≠ authorization |
| Instruction architecture | `docs/engineering/AI-INSTRUCTIONS-ARCHITECTURE.md` | 5-layer hierarchy, mirror-refresh, anti-bloat |
| Doc router | `docs/DOCUMENTATION_MAP.md` | Which document governs which concern |
| Interview owner | `docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md` | Mandatory Tier 2 pre-implementation interview |
| Security/Git owner | `docs/engineering/SECURITY_AND_GIT_GATES.md` | Gitleaks, compliance boundary, rebase/release safety |
| Engineering baselines | `docs/engineering/ENGINEERING-CHECKLIST.md` | 14 domain minimums (§A–§N) |
| Traceability | `docs/planning/13-TRACEABILITY-MATRIX.md` + `14-SPECIFICATION-UPDATE-REGISTER.md` | Feature/spec change tracking |
| Agent registry | `docs/agent/agents/docs-writer.md` | Canonical `docs-writer` definition |

## 8. Generated, archived, duplicated, deprecated

| Class | Paths |
|---|---|
| Generated (never hand-edit) | `functions/lib/*.js`, `dist*/`, `package-lock.json`, `public/*.map`, `.playwright-mcp/` |
| Archived (read-only evidence) | `docs/archive/`, `docs/engineering/archive/`, `scripts/archive/`, `docs/engineering/archive/2026-10-02-instruction-refactor/` (pre-refactor `AGENTS`/`GEMINI`/`CLAUDE` copies) |
| Duplicated (known) | `eslint.config.js` vs `eslint.config.ts` (verify which governs); root `ARCHITECTURE.md`/`DESIGN.md` vs `docs/` counterparts (root suite is tracked by negation). Resolved 2026-10-27: `pnpm-lock.yaml` deleted, `package-lock.json` is the only lockfile |
| Deprecated | `src/theme/colors.ts` + `capeTownPalette.ts` (removed 2026-08-04 — never restore); legacy AI Studio provisioning (`studio-77615614-4629c`) reference; `test:security`/`test:cct`/`test:planning` script names (never existed — do not invoke) |
| Gitignored session state | `.ai-memory/` (timestamped session notes), `.agents/*` local state, `node_modules/`, coverage/caches |

## 9. Sensitive files (redacted metadata only)

| Path pattern | Status |
|---|---|
| `.env`, `.env.*` (except `.env.example`) | Gitignored; production/secret values — never listed, printed, or committed |
| `AZURE_STORAGE_CONNECTION_STRING`, `GEMINI_API_KEY`, service-account keys | Server-env-only — never in code, logs, or docs |
| Credential-adjacent worktree files (exports/backups) | If present they are untracked machine-local state, not repo content — not enumerated here |
