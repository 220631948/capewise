# CapeWise — AI Agent Handbook (`AGENTS.md`)

Compact contract for agents working on this repo. Precedence: user instruction > this file > canonical docs (`docs/engineering/`, `docs/ai/gemini-integration.md`) > nested `AGENTS.md` > adapters. Adapters compress; they never extend.

**Purpose & precedence:** CapeWise is a multi-tenant urban property intelligence and WebGIS platform focused on Cape Town and the Western Cape. Every rule below is subordinate to the current user instruction, and every adapter of this file may compress it but never extend or contradict it. Report contradictions rather than silently choosing an interpretation.

**Citation contract:** cite rules by heading name, never by section number — `AGENTS.md → "Quality gates"`. Section numbers were removed on 2026-11-30 because a compaction had orphaned 717 live citations repo-wide. Do not reintroduce `§N`.

## Stack (verified against `package.json`)

- React 19 + Vite `^8.3.5` + Tailwind CSS v4 (`@theme` in `src/index.css`)
- MapLibre GL `^6.15`, Turf.js, `@vis.gl/react-google-maps`, React Router 8, Zustand
- Express 5 (`server.ts`), Firebase Auth + Firestore (dev), PostgreSQL via Drizzle (`src/db`), Azure Blob (prod uploads)
- npm + `package-lock.json` only — never pnpm/yarn. Node 24 LTS (`>=24.15.0`, pinned via `.nvmrc`) in local dev and CI.

## Exact commands

- `npm run dev` — `tsx server.ts`; Vite middleware mounted inside Express (no separate dev server). HMR port follows `PORT`/`CLIENT_PORT`.
- `npm run build` — `vite build` + esbuild server bundle → `dist/`
- `npm run start` — `NODE_ENV=production node dist/server.cjs`
- `npm run typecheck` — `tsc --noEmit && tsc -p scripts/learning/tsconfig.json --noEmit && tsc -p bin/tsconfig.json --noEmit && tsc -p tsconfig.tooling.json --noEmit` (covers root, strict `scripts/learning/`, strict `bin/`, and `tsconfig.tooling.json` for root configs, `e2e-verification/`, and active operational/QA scripts; migrate remaining legacy `scripts/` incrementally into `tsconfig.tooling.json` without weakening existing configs)
- `npm run lint` — `eslint --max-warnings=1879 src/ server.ts bin/ scripts/learning/ scripts/qa/ scripts/data/ functions/src/ firestore.rules && npm run typecheck`
- `npm run test:discover` — auto-discovered CI-safe test suite (`scripts/qa/run-discovered-tests.mjs`; supports `--list`, `--shard=<index>/<total>`, and `--quarantined`, splits `ENV_EXCLUDED_TESTS` vs `QUARANTINED_TESTS` with a ratchet cap enforced by `scripts/qa/run-discovered-tests.test.mjs`, and emits a quarantined suite banner to `$GITHUB_STEP_SUMMARY` on unsharded/shard-1 CI runs; used by the 4-leg CI `tests` matrix)
- `npm run test:quarantine` — runs all suites in `QUARANTINED_TESTS` (`scripts/qa/run-discovered-tests.mjs --quarantined`), prints per-suite pass/fail status, flags passing suites as promotion candidates, and appends a Markdown status table to `$GITHUB_STEP_SUMMARY` when set (non-blocking CI `tests-quarantine` job). Promotion workflow: fix a quarantined suite locally, confirm it passes via `npm run test:quarantine`, remove it from `QUARANTINED_TESTS` in `scripts/qa/run-discovered-tests.mjs`, and decrement `MAX_QUARANTINED_TESTS` in `scripts/qa/run-discovered-tests.test.mjs`.
- `npm run test:all` — delegates to `npm run test:discover` (used by `npm run gates` and `.github/workflows/deploy-production.yml`)
- `npm run test:quality`, `npm run test:authz`, `npm run test:domain`, `npm run test:unit` — focused manual test lanes (validated by `npm run qa:test-scripts`)
- `npm run qa:test-scripts` — verify `package.json` test scripts have no stray runner tokens, duplicates, or missing files (CI `security-compliance` job)
- `npm run qa:ci-parity` — verify blocking `.github/workflows/ci.yml` gates match `package.json` `gates`, `AGENTS.md`, and `.agents/skills/quality-gates/SKILL.md` and block retired commands across live instruction surfaces (CI `security-compliance` job)
- `npm run qa:functions-guard` — verify `functions/lib/` is untracked in git and `firebase.json` `functions.predeploy` runs `npm --prefix functions ci` before `npm --prefix functions run build` (CI `functions-build` job)
- `npm run citations:gate` — verify instruction citations have no dead numbered sections above the ratchet baseline (`scripts/qa/citation-drift-baseline.json`) or unresolved heading references; after cleaning up legacy numbered cites, run `npm run citations:gate -- --update-baseline` (CI `security-compliance` job)
- `npm run citations:statutory` — verify PermitWise statutory citations stay within verified MPBL ranges and registry allowlist with zero banned claims (CI `security-compliance` job)
- `npm run jargon:gate -- --dir .` — verify user-facing copy under `src/` contains no internal engineering jargon leaks (CI `security-compliance` job)
- `npm run security:scan` — gitleaks (whole history)
- `npm run security:gate` — `bash scripts/quality/security-gate.sh` (local/CI secret scan with `.gitleaks.toml` and `--redact`; mirrors `security-compliance` using the pinned Gitleaks CLI)
- `npm run smoke` — `tsx scripts/smoke-test-deployment.ts` (pass `--require-contracts` or set `REQUIRE_CONNECTOR_PROBES=true` to fail closed on skipped BigQuery/OpenAQ connector probes; default skips cleanly when credentials are unset)
- `npm run smoke:contracts` — `tsx scripts/probe-connector-contracts.ts` (standalone BigQuery `dryRun: true` + OpenAQ v3 schema probes; supports `--require-contracts` and `REQUIRE_CONNECTOR_PROBES=true`)
- `npm run smoke:open-data` — `tsx scripts/verify-open-data-catalog.ts` (live ArcGIS open-data catalog, WCG health, story chapters, and connector `outFields` drift check; scheduled daily in `.github/workflows/open-data-drift-check.yml`, excluded from offline `npm run gates`)
- `npm run test:spatial`, `npm run test:hooks`, `npm run test:health` — focused suites
- Playwright: `npx playwright test` (specs in `e2e-verification/`)
- Deploys: `npm run deploy:azure` / `npm run deploy:hosting` / `npm run deploy:all` (API first, then hosting). No bare `deploy` script.
- There is **no** `npm test`. `test:security`/`test:cct`/`test:planning` do not exist (phantom-script hazard). `scripts/qa/verify-documented-scripts.mjs` fails on any `npm run <name>` cited in governance that `package.json` lacks.

## Entrypoints & boundaries

- `server.ts` — Express host (`/api/*`), Azure App Service at `https://capewise-fd-dev-api.azurewebsites.net`, health `/api/health`. Dev: `tsx server.ts`; prod: `dist/server.cjs`.
- `src/pages/app/MapPage.tsx` — owns viewState + data fetching for `/app/map`. Zones under `src/pages/app/map/` (`MapCanvasZone`, `MapToolsZone`, `MapStatusZone`, `MapSearchZone`, `MapWorkspacePanels`, `MapWorkspaceContext.tsx`).
- `src/components/map/` — map UI: `MapCanvas.tsx` (hierarchy raster-under-vector, controls, status overlays), plus layer/toolbar/drawer/analysis/controls subdirs.
- `src/agent-core/` — framework-free engine (`createEngine`, `MAX_STEPS = 8`), shared by `server.ts` and `scripts/poc6-demo.ts`. Never import Express/Firebase inside it.
- `functions/` — separate Firebase Functions package (`nodejs24`), never hand-edit `lib/`.

## Non-negotiable constraints

### GIS & Projection Mandates

- Interchange boundary is EPSG:4326 `[longitude, latitude]`; reject `[0,0]` (Null Island); `toEPSG3857` **throws** beyond ±85.0511 lat and clamps nothing.
- Render boundary is EPSG:3857 via MapLibre. Validate topology before parcel geometry updates.

### Map State & Preference Persistence

- 10 core UI states must be handled (Loading, Success, Empty, Error, Unauthorized, Forbidden, Offline, Slow network, Retry, Partial failure).
- Never debounce instant-feedback inputs (draw, pan, zoom, sliders); debounce search ≥300ms and viewport persistence ≥2000ms.

### Municipal Valuation Tiers

- Never hardcode valuation rates — delegate to `coctFY2025()` (`src/services/SpatialComputationService.ts`).

### Security, Roles & Tenancy

- Auth/tenancy: claims first, profile second; no self role-escalation; authentication ≠ authorization. Firestore `/users/` roles: `super_admin`, `tenant_admin`, `standard_user`.
- Preserve tenant isolation and server-side authorization. Never treat UI-only feature restrictions as security controls.
- Do not expose credentials or sensitive tenant information.

### No Governance Markers in User Output

- Never place internal governance markers (`AGENTS.md §N`, `Spec §N`, etc.) in user-reachable output — JSX text, product copy, API error messages, generated reports, PDFs or CSVs. Say the mechanism, not the governance reference. Statutory citations (NHRA §34, MPBL §35, MPRA §49, §13quad) stay. Enforced by `npm run governance:gate`.

### Design System & Token Contract

- Single source `src/index.css`. Use `primary-*` (blue `#0e98d9`), `surface-50–900`, `state-*`, `focus-ring`.
- Never raw hex, `indigo-*`, `white`/`black`/`slate-*`/`zinc-*` for surfaces/borders. `surface-950` only inside `.public-editorial` (LPD-005); never in authenticated app surfaces.

### File Documentation Headers

- Every source file you create/edit must carry the `FILE:` header (first code comment; skeleton in the documentation-headers domain doc). `.md`/config use slim `<!-- FILE: -->` headers.

### AI / Gemini Integration & PII

- Run `scrubParcelData` (`src/services/geminiService.ts`) before any parcel payload reaches an LLM. `GEMINI_API_KEY` server-only (never `VITE_`).

## Canonical detail layers

Detail lives in `docs/engineering/domains/`; this file carries the summary. Cite the domain doc directly when its heading is the target.

| Concern | Canonical doc |
|---|---|
| Provisioning, Azure/Firebase topology, deploy runbook | `docs/engineering/domains/cloud-and-deployment.md` |
| Spatial/projection rules, CoCT data governance | `docs/engineering/domains/spatial-and-projections.md` |
| Valuation formulas, statutory tier bands | `docs/engineering/domains/municipal-valuation.md` |
| Tenancy, roles, authorization | `docs/engineering/domains/tenancy-and-authorization.md` |
| Design tokens | `docs/engineering/domains/design-tokens.md` |
| `FILE:` header rule | `docs/engineering/domains/documentation-headers.md` |
| Agent-core contracts, evidence tiers | `docs/engineering/domains/agent-core.md` |
| Git, CI and gates | `docs/engineering/domains/git-and-ci.md` |
| Operating rules, instruction governance, doc routing | `docs/engineering/agent-operating-contract.md` |
| Claim taxonomy, injection hygiene, scoping, completion | `docs/engineering/AI-AGENT-GOVERNANCE.md` |

## Nested `AGENTS.md` discovery

Before changing a file, read every `AGENTS.md` from repo root down to that directory (root → target). Registered scoped files: `src/components/`, `src/server/`, `src/backend/`, `src/agent-core/`, `src/mcp/`, `src/db/`, `docs/`, `docs/planning/`, `functions/`. `src/` itself has none (root rules apply). Chain-walk is an optimisation; the registry is authoritative. Reading, listing and searching are not gated. Helper: `scripts/quality/discover-instructions.sh`.

## Git workflow

- Never commit/work on trunk. Resolve trunk dynamically: `git rev-parse --abbrev-ref origin/HEAD` (→ `origin/master`; CI enforces `master` as the sole trunk branch).
- Fetch upstream first (`git fetch --all --prune`), work on short-lived `feat/*`/`fix/*`/`chore/*` branches, rebase onto trunk, one branch per task, never mix unrelated work.
- `git push --force` forbidden without authorization (use `--force-with-lease` on isolated branches only). Never force-push to trunk.
- Diff hygiene before completing: `git status`, `git diff --stat`, `git diff`. Stage explicit paths, never `git add -A`. Conventional commits `type(scope): subject`.
- Conflict triage & lockfiles: `.github/workflows/jules-pr-reconcile.yml` labels conflicting PRs with hot-file tags (`conflict:package-json`, `conflict:package-lock`, `conflict:server-ts`, `conflict:ci-yml`, `conflict:pages-app`) and wave priority (`conflict-wave:1`–`4`). Root `.gitattributes` applies `merge=union` only to append-only files (`CHANGELOG.md`) — never structured JSON/YAML/TS/lockfiles. Resolve `package-lock.json` conflicts by regenerating: `git checkout --theirs package-lock.json && npm install --package-lock-only && npm ci` (see `docs/engineering/domains/git-and-ci.md`).

## Quality gates

Run before push/merge; paste output tails. For a unified local sweep of fast blocking checks, run `npm run gates` (runs `qa:dms-schedule`, lint/typecheck, `ui:tokens`, `test:all`, `qa:conflict-markers`, `qa:test-scripts`, `verify-lazy-chunk-boundaries.mjs --if-built`, `qa:maplibre-worker`, `qa:reachability`, `security:env-names`, `security:gate`, `compliance:check`, `docs:links`, `citations:gate`, `citations:statutory`, `docs:specs`, `docs:mermaid`, `governance:gate`, `jargon:gate`, `qa:ci-parity`, `qa:functions-guard`, and `npm --prefix functions run build`).

```bash
npm run qa:dms-schedule
npm run typecheck # root, scripts/learning/, bin/, and tsconfig.tooling.json (root configs, e2e-verification/, active operational & scripts/qa/ scripts; ratchet remaining legacy scripts/ incrementally)
npx eslint --max-warnings=1879 src/ server.ts bin/ scripts/learning/ scripts/qa/ scripts/data/ functions/src/ firestore.rules
npm run ui:tokens
npm run qa:maplibre-worker
npm run build
npm run qa:lazy-chunks
npm run test:discover
npm run qa:conflict-markers
npm run qa:test-scripts
npm run qa:reachability
npm run qa:ci-parity
npm run security:scan
npm run security:gate
npm run security:env-names
npm run compliance:check
npm run docs:links
npm run citations:gate
npm run citations:statutory
npm run docs:specs
npm run docs:mermaid
npm run governance:gate -- --dir .
npm run jargon:gate -- --dir .
npm run qa:functions-guard
npm --prefix functions run build
```

Shell scripts additionally: `bash -n` + `shellcheck`.

GitHub Actions workflows additionally (mirrors `jobs.security-compliance` in `.github/workflows/ci.yml`; not part of offline `npm run gates` because CI downloads `actionlint`):

```bash
actionlint
zizmor --no-online-audits .github/workflows/ .github/actions/
```

Accessibility audit (mirrors `jobs.a11y-audit` in `.github/workflows/ci.yml`; browser-dependent Playwright + `@axe-core/playwright` suite, run separately against a built local server rather than inside `npm run gates`):

```bash
npm run build
node scripts/qa/a11y-ci-audit.mjs --base-url http://127.0.0.1:3001 --out-dir a11y-audit-out
```

**Proof discipline:** a gate that did not run is NOT RUN, never green. Wrapper exit codes can mask earlier failures (tsx IPC EPERM returns 0) — verify by reading the actual output. Evidence beats assertion; state exact commands and their tails.

## Completion protocol

After any code change:

1. Dispatch the repo-registered `docs-writer` agent (`.claude/agents/docs-writer.md`, inline fallback) to sync documentation (`FILE:` headers, `docs/`, freshness entries if a contract moved).
2. Write one completion note to `.ai-memory/<YYYY-MM-DD>T<HHMMSS>+0200-<tool>-<slug>.md` (tool, branch, task, progress, changed files, verify tail). `.ai-memory/` is gitignored — never commit it, never treat it as repo policy.
3. Only after both may the change be reported complete.

## Work modes

DISCOVER (read-only, no product code) → PLAN (plan + explicit approval, no code) → IMPLEMENT (one READY task, gates + completion protocol) → RESUME (re-read handoff, preserve uncommitted changes). Max 3 concurrent subagents, depth ≤ 2, ≤ 8 invocations per task; one responsibility + explicit file ownership each. End every task with a report.

## Agent skills

### Issue tracker

Hybrid: GitHub Issues (`gh`, remote `220631948/capewise`, four forms in `.github/ISSUE_TEMPLATE/`) for externally visible work, local markdown under `.scratch/` for internal engineering work — with `docs/planning/15-NEXT-WORK-QUEUE.md` still the sole authoritative dispatch queue. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary, unchanged — the five canonical roles as both skill and tracker labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. ADRs are the numbered `ADR-NNNN-*.md` files in `docs/decisions/` (plus `docs/product/decisions/`); there is no root `GLOSSARY.md` yet — proceed silently, and create one only lazily via `/domain-modeling`. See `docs/agents/domain.md`.

## Automation

Three layers run without being asked. They are a convenience net, not a substitute for the gates above — a clean hook never proves a change correct.

### Hooks (`.claude/settings.json`, machine-local and gitignored)

- **PreToolUse / `Bash`** — denies `git push` and `git reset --hard` before they run, with a reason pointing here. Run the command yourself with the `!` prefix if you intend it.
- **PostToolUse / `Edit|Write`** — runs `eslint --quiet` on any `src/**` `.ts`/`.tsx` file just edited and feeds failures back into the agent's context via `hookSpecificOutput.additionalContext`.
- `.claude/settings.json` is gitignored, so edits to it never appear in `git status`. Verify by reading the file back.

### Repo skills (`.agents/skills/`, symlinked into `.claude/skills/`)

| Skill | Invoke when |
|---|---|
| `quality-gates` | Before claiming done: the exact command list, the known env-blocked gates, and the false-green wrappers to distrust |
| `gis-invariants-check` | Before or during any spatial change: EPSG/`[lon,lat]` ordering, Null Island rejection, `coctFY2025()` delegation, `scrubParcelData` before LLM payloads |

### Read-only reviewer subagents (`.agents/custom-agents/`, symlinked into `.claude/agents/`)

| Agent | Dispatch before merging |
|---|---|
| `gis-invariants-reviewer` | Any spatial change — invariants above; reports findings, never edits |
| `token-compliance-reviewer` | Any UI change — token contract, banned colour families, `surface-950` exception, contrast in both themes |

These reviewers are independent and must not be the author of the change under review. Authoring rules for all of the above: `docs/engineering/agent-operating-contract.md`.