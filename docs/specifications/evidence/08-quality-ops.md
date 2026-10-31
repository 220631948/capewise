<!--
FILE: docs/specifications/evidence/evidence/08-quality-ops.md
PURPOSE: Forensic evidence pack from the 2026-10-07 repository audit that underpins the docs/specifications/ suite.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: No secret patterns found; unchanged.
-->

# Evidence Pack 08 — quality-ops (Testing, CI/CD, Deployment, Observability, Ops)

FILE: /tmp/capewise-spec/evidence/08-quality-ops.md
PURPOSE: Forensic, read-only inventory + verification of the CapeWise test, CI/CD, deployment, observability and operations surface.
LAST-VERIFIED: 2026-10-07 (all `file:line` citations observed in this session; commands actually run are pasted in §8)

---

## 1. Scope

Covered: `package.json` scripts; all `*.test.ts` / `*.spec.ts`; `e2e-verification/**`; both Playwright configs; `scripts/**` (deploy, smoke, qa, db, seed, agent demo, archive); `.github/workflows/**` (10) + `.github/actions/**` (2); `.githooks/**`; `firebase.json`, `.firebaserc`, `apphosting.emulator.yaml`, `firebase-blueprint.json`, `.gitleaks.toml`; `vite.config.ts`, `tsconfig.json`, `eslint.config.js|ts`, `functions/**`; Azure App Service packaging (`dist/server.cjs`); observability (`/api/health`, traceId, logging, diagnostics utils, error boundaries, crash reporting); onboarding runbook; rollback/DR evidence.

Excluded (other domains): Firestore rules semantics, tenant-authz code review, Drizzle schema contents, agent-core tool inventory, UI/route inventory.

Repo state during analysis: branch `master`, `origin/HEAD → origin/master`. HEAD **moved mid-session**: it was `d00572a` (2026-10-07, with 9 dirty files — `src/pages/app/MapPage.tsx`, `src/components/map/DockedHUDToolbar.tsx`, `playwright.appmap.config.ts`, `e2e-verification/app-map-probe.spec.ts`, `e2e-verification/map-workstation-composition.spec.ts`, 5 `qa_artifacts/app-map/*.json`) when this pass started and is `c46850d` ("docs(qa): finalize Section 32/33 certification…") at close, with only an untracked `docs/specification/` remaining — i.e. another agent committed this tree while this analysis ran. All citations were re-spot-checked against the new HEAD (package.json:14, ci.yml:73/96, server.ts:877, scripts/seed.ts:228, 40 checks) and still hold. The tree churn is itself evidence for §5 R16.

---

## 2. Inventories

### 2.1 `package.json` scripts — exhaustive (15, `package.json:7-21`)

| # | Script | Literal command | What it really runs | Wired into CI? |
|---|--------|-----------------|---------------------|----------------|
| 1 | `dev` | `tsx server.ts` | Single Express 5 process on `PORT‖3000` (`server.ts:289`) with Vite dev middleware mounted in-process (`server.ts:7996-8006`). There is **no separate Vite dev command**. | no (CI never runs dev) |
| 2 | `build` | `vite build && esbuild server.ts --bundle --platform=node --format=cjs --external:vite --sourcemap --define:import.meta.env=process.env --outfile=dist/server.cjs` | Client bundle (`dist/`, sourcemaps off via `vite.config.ts:196`) + server CJS bundle **with** `--sourcemap` (produces `dist/server.cjs.map`) | yes (`ci.yml:93`) |
| 3 | `start` | `NODE_ENV=production node dist/server.cjs` | Production branch (`server.ts:8007-8048`) serving `dist/` statically + SPA fallback | no |
| 4 | `preview` | `vite preview` | Vite static preview only; does **not** serve `/api` | no |
| 5 | `seed` | `tsx scripts/seed.ts` | Writes to **live Firebase project `capewise-fd-dev`** (see §5 R1) | no |
| 6 | `clean` | `rm -rf dist` | Build-artifact removal | no |
| 7 | `lint` | `eslint src/ && tsc --noEmit` | Two gates in one; scope = `src/` only, **not** `server.ts`/`scripts/` | no (CI runs the two steps separately with a glob) |
| 8 | `test:quality` | `tsx src/services/planning/capewise-quality.regression.test.ts` | 40-check offline regression suite (§2.2) | yes, but CI invokes the file directly via `npx tsx` (`ci.yml:96`), not the npm script |
| 9 | `security:scan` | `gitleaks detect --verbose --redact` | Full-repo + history scan (662 commits, 73.2 MB) | no — CI uses `gitleaks/gitleaks-action@v2` (`ci.yml:73`) instead |
| 10 | `security:protect` | `gitleaks protect --staged --verbose --redact` | Staged-diff scan | no |
| 11 | `prepare` | `git config core.hooksPath .githooks \|\| true` | Installs hooks on every `npm install`/`npm ci`; failure silently swallowed (`\|\| true`) | incidental |
| 12 | `deploy:hosting` | `./scripts/deploy-firebase.sh` | Manual operator deploy (§2.5) | no |
| 13 | `deploy:azure` | `./scripts/deploy-azure.sh` | Manual operator deploy | no |
| 14 | `deploy:all` | `./scripts/deploy-all.sh` | Manual dual-cloud release | no |
| 15 | `smoke` | `tsx scripts/smoke-test-deployment.ts` | 16 live assertions against prod hosts | yes (`deploy-production.yml:186`) |

**Absent scripts (FACT, by full enumeration above):** no `test`, no `test:unit`, no `test:e2e`, no `test:coverage`, no `lint:fix`, no `format`, no `db:migrate` / `db:generate` / `db:push` / `db:studio`, no `emulators` / `serve`, no `deploy:functions`, no `functions:logs`, no `typecheck`, no `dev:frontend`, no `dev:api`.

Dependency-classification note (FACT): `drizzle-kit` (`package.json:81`), `esbuild` (`:83`), `tsx` (`:115`), `typescript` (`:116`), `vite` (`:120`), `@vitejs/plugin-react` (`:72`), `tailwindcss` (`:114`) and all `@types/*` sit in **`dependencies`**, not `devDependencies`; `@playwright/test`, `lighthouse`, `chrome-launcher`, `@axe-core/playwright`, `eslint*` are correctly in `devDependencies` (`:148-167`).

### 2.2 The wired regression suite — `src/services/planning/capewise-quality.regression.test.ts` (1021 lines, 40 checks)

Runner: hand-rolled `check(name, fn)` recorder (`:123-134`) using `node:assert/strict`; summary line `SUMMARY passed=N failed=N` (`:1011`); `process.exitCode = 1` on any failure (`:1016`). No framework, no coverage, no per-test isolation, no parallelism.

All 40 check names, in order (verbatim):
`coordinate-order/retreat-lng-first`, `coordinate-order/buffer-forms-agree`, `null-island/rejected-everywhere`, `coordinate-range/guards`, `topology/self-intersection-and-rings`, `topology/valid-multipolygon-accepted`, `adapter/allowlist-limit-bbox`, `rule-engine/versioning-and-verdicts`, `evidence/lineage-tenant-version`, `mcda/normalisation-and-tiers`, `hotspot/privacy-aggregation`, `forecast/cagr-cap-risk-math`, `climate/bands-and-pinning`, `tenant/isolation-service-layer`, `api/planning-tenant-auth-wiring`, `api/planning-require-bearer-strict`, `api/admin-auth-diagnostics-rbac`, `rules/anti-escalation-pinned`, `jobs/lifecycle-transitions`, `agent/tool-policy-denial`, `agent/prompt-injection-resistance`, `agent/empty-evidence-advisory`, `rates/retreat-fy2025-regression`, `comps/ranking-and-nan-guard`, `valuation/model-and-fallback`, `contracts/civic-category-union-drift`, `observatory/metrics-and-report`, `catchment/500m-buffer-normalization-and-guards`, `catchment/query-intersecting-features-true-geometry`, `catchment/amenity-buffer-stats-and-drawing-spec`, `zoning/dms2015-statutory-development-envelope`, `environmental/cape-flats-low-lying-stormwater-detection`, `valuation/comparables-filter-and-rank-algorithm`, `comparables/cma-studio-radius-zoning-recency-filtering`, `cadastre/sg26-code-length-and-formatting`, `api/add-member-rbac-hardening`, `cadastre/search-autocomplete-sg26-and-zoning-badges`, `evidence/engine-and-finding-invariants`, `spatial/coordinate-validation-utilities`, `environmental/flood-and-water-table-risk-evaluation`.

Composition: 33 checks execute real service code; **7 are static source-text assertions** that `readFileSync` a repo file and test for substrings — `:368-378` (`server.ts` slice of 6000 chars before the pre-screen route), `:382-394` (3200-char slice of `resolvePlanningTenant`), `:397-405` (1500-char slice of `/api/admin/auth-diagnostics`), `:408-416` (`firestore.rules` regex), `:905-914` (3000-char slice of `/api/add-member`). Fixture: single parcel `RETREAT_1029` (`:102-114`), tenant `tenant_companya` (`:116`). Pinned numeric expectations include FY2025 monthly rates `513` / commercial `1294` / utility total `978` (`:499-509`).
Boot side effect: initialises the real Firebase client SDK with `memoryLocalCache` (observed log `[Firebase] Initializing Firestore with Database ID Input: (default)`), yet **no env vars and no network are required** — it runs green from a clean clone.

### 2.3 Other test assets — exhaustive

| File | Kind | Cases | Wired to any runner/CI? | Status when run 2026-10-07 |
|---|---|---|---|---|
| `src/services/planning/capewise-quality.regression.test.ts` | tsx regression | 40 checks | `npm run test:quality` + `ci.yml:96` | **PASS 40/40** |
| `scripts/auth-guard.test.ts` | `node:test` via `tsx --test` | 10 | **No** | **PASS 10/10** |
| `scripts/search-authorization.test.ts` | `node:test` | 15 (3 suites) | **No** | **PASS 15/15** |
| `scripts/security-guardrails.test.ts` | `node:test` | 17 | **No** | **FAIL 16/17** (see §5 R4) |
| `src/components/__tests__/TenantAuthGuard.security.test.ts` | assert script | 3 | **No** | never imports the component; tests a locally re-implemented copy of the predicate (`:36-48`) — tautological |
| `e2e-verification/verification.spec.ts` | Playwright, 1244 L | 25 tests (labelled "22 Checks") | No CI | not run (needs Chrome at `/opt/google/chrome/chrome` + `:3000`) |
| `e2e-verification/app-map-probe.spec.ts` | Playwright | 4 tests, 12 `expect()` | No CI | not run |
| `e2e-verification/planning-intelligence.spec.ts` | Playwright | 1 journey, 42 `expect()` | No CI | not run |
| `e2e-verification/deal-pipeline-journey.spec.ts` | Playwright | 1 journey, 11 `expect()` | No CI | not run |
| `e2e-verification/landing-3d.spec.ts` | Playwright | 6 tests, 13 `expect()` (one conditional `test.skip()` at `:75`) | No CI | not run |
| `e2e-verification/map-workstation-composition.spec.ts` | Playwright | 1 test titled "S0 through S12 Visual Regression and Zero-Error Audit" | No CI | **only 3 assertions** (`:132,:138,:309`); S0–S12 matrix is written as evidence, not asserted |
| `scripts/test-neighborhood-slice1.ts` | assert script | 42/42 assertions | `deploy-production.yml:95` only | **PASS 42/42** |
| `scripts/test-neighborhood-slice2.ts` / `-slice5.ts` / `-tenant-cache.ts` | assert scripts | ~39 / ~24 / ~10 assert calls | `deploy-production.yml:96-98` | not run this session |

Playwright configs: `playwright.config.ts` (testDir `e2e-verification`, `baseURL http://localhost:3000`, `webServer: npx tsx server.ts` health-probed at `/api/health`, `reuseExistingServer: true`, `workers: 1`, `retries: 0`, 4 projects) and `playwright.appmap.config.ts` (testMatch `app-map-*.spec.ts`/`map-workstation-*.spec.ts`, `baseURL = APP_MAP_BASE_URL‖http://localhost:3009`, **no webServer**, output `qa_artifacts/app-map/`). Both hardcode `executablePath: '/opt/google/chrome/chrome'` (`playwright.config.ts` projects; `playwright.appmap.config.ts:68-70`). Neither config is referenced by any npm script or workflow.

Ad-hoc script families under `scripts/` (tracked counts): `test_*.ts` 22, `test-*.ts` 27 (incl. 13 legacy `scripts/archive/test-*.{js,cjs}`), `verify-*.ts/.mjs` 7, `verify_*.cjs` 2, `diagnose-*` 3, `audit_*` 2, `inspect-*` 3, `run-*` 4, `qa/` 14, `db/` 2, `maintenance/` 1, `examples/` 1, `testing/` 1, `output/` 1. **104 tracked files under `scripts/`; 9 are referenced by `package.json`, a workflow, an action, or a git hook; 95 are orphaned** (i.e. nothing in the repo runs them automatically — including all three security `.test.ts` suites and `scripts/qa/verify-documented-scripts.mjs`).

### 2.4 CI/CD surface — exhaustive

Workflows (10) in `.github/workflows/`:

| Workflow | name | Triggers | Jobs / gates | Blocking? |
|---|---|---|---|---|
| `ci.yml` | CI & Security Checks | push+PR `master`,`main`, dispatch | `validate` (gitleaks@v2 `:73`, eslint `:87`, tsc `:90`, build `:93`, tsx regression `:96`) → `gate` (`:98-105`) | yes (posts literal `CI & Security Checks` context) |
| `deploy-production.yml` | Production Deployment (Firebase & Azure) | **push `master`/`main`** `:44-45`, dispatch (`target`, `skip_tests`) | `validate_and_test` (eslint, tsc, 4× slice tests `:95-98`) → `deploy_azure` + `deploy_firebase` (parallel) → `smoke_test` | yes, and it **auto-deploys production on every trunk push** |
| `firebase-hosting-merge.yml` | Deploy Firebase Hosting (merge) | push `master`/`main` `:50-52`, dispatch | eslint, tsc, build, `action-hosting-deploy@v0 channelId: live` `:75-80` | duplicates the Firebase half of `deploy-production.yml` |
| `codeql.yml` | CodeQL Security Analysis | push/PR trunk, Mon 06:00 cron, dispatch | `init` + `analyze` with `upload: false` `:78` | **findings discarded** |
| `security-scan.yml` | Security Scan | Mon 06:00 cron, dispatch | `npm audit --audit-level=high` `:60` | report-only (red scheduled run) |
| `lighthouse-ci.yml` | Lighthouse CI Baselines | push on branch `feat/planning-scheme-heritage-package` `:53`, dispatch, daily 03:00 | matrix 2 URLs × 2 devices × 3 runs; `aggregate` writes `budget-report.md` | **no threshold asserted**; measures only |
| `pr-title-lint.yml` | PR Title Lint | PR opened/edited/sync/reopened | `amannn/action-semantic-pull-request@v6.1.1` | yes |
| `pr-labeler.yml` | PR Labeler | PR opened/sync/reopened | `actions/labeler@v5` (`.github/labeler.yml`) | no |
| `dependabot-automerge.yml` | Dependabot Automerge | PR | `gh pr merge --auto --squash` for same-major bumps | auto-merges bot PRs |
| `release.yml` | Release | dispatch (`version`) | semver regex → `git tag` + `gh release create` | no build/deploy attached |

Composite actions (2): `.github/actions/setup-node-npm/action.yml` (Node 22 + `npm ci`) — used once, by `security-scan.yml:56`; `.github/actions/run-gates/action.yml` (eslint + tsc) — **referenced by zero workflows** (grep over `.github/` returns only the `setup-node-npm` hit).

Git hooks (`.githooks/`, installed by `npm run prepare`):
- `pre-commit`: forbidden-path regex `(\.env(\..+)?$|^seeded_credentials\.json$|credentials_export\.md$|\.pem$|\.key$|\.pfx$|\.pkcs12$)` (`:22`), then `gitleaks protect --staged` if the binary exists, else a narrow 5-pattern fallback (`:44-49`).
- `pre-push`: `gitleaks detect` **only if** `command -v gitleaks` (`:22-28`, no else branch → silently skipped when absent), then `npx eslint --quiet "src/"` (`:32`), then `npx tsc --noEmit` (`:39`). It does **not** run `test:quality`, `npm run build`, or Playwright.
- Local state check: `git config core.hooksPath` → `.githooks` (set); `gitleaks` present at `/usr/bin/gitleaks`.

Dependabot (`.github/dependabot.yml`): weekly `npm` (`/`) and weekly `github-actions`, patch+minor grouped, 10/5 PR limits. **No entry for the `functions/` ecosystem**, so `functions/package.json` is never bumped by Dependabot.

### 2.5 Deployment artifacts — exhaustive

`scripts/deploy-firebase.sh`: `firebase login:list` check → `npm run build` (unless `--no-build`) → require `dist/index.html` → `firebase deploy --only hosting --project capewise-fd-dev` → `curl -s -f -I https://capewise-fd-dev.web.app | head -n 5` as "verification". Flags `--no-build`, `--skip-smoke`.
`scripts/deploy-azure.sh`: `az account show` check → `npm run build` → stage `.deploy/azure/azure-stage/{dist/server.cjs,package.json,firebase-applet-config.json}` (`:78-84`) → `zip -r .deploy/azure/azure-app.zip` → `az webapp deploy --resource-group capewise-storage-rg --name capewise-fd-dev-api --type zip --async false` → `sleep 5` → `npx tsx scripts/smoke-test-deployment.ts`.
`scripts/deploy-all.sh`: `npm run build` once → `deploy-azure.sh --no-build --skip-smoke` → `deploy-firebase.sh --no-build --skip-smoke` → `sleep 5` → smoke. Order = **Azure first, Firebase second**.
`deploy-production.yml` packaging `:122-129` mirrors the shell staging (same three files) and deploys with `azure/webapps-deploy@v3` + `AZURE_WEBAPP_PUBLISH_PROFILE`.
Neither path ships `node_modules` (runtime depends on the esbuild bundle, `--external:vite` only) and neither ships `dist/server.cjs.map`, `dist/index.html`, or `dist/assets/*` to Azure. **No workflow deploys Cloud Functions or Firestore rules/indexes** (`firebase.json:8-14` declares functions runtime `nodejs24` + `predeploy npm --prefix functions install`; only `--only hosting` appears anywhere in scripts/CI).

Cloud Functions (`functions/src/index.ts:80-82` re-exports): `gisAgent` (v1 `https.onRequest`, `gisAgent.ts:105`), `validateInviteCode` (v2 `onCall`, `invite.ts:106`), `onPropertyCreated` / `onPropertyUpdated` (v2 firestore triggers on `erfs/{erfId}`, `watchlistAlerts.ts:173,179`). Client usage found: `validateInviteCode` via `httpsCallable` (`src/components/auth/InviteTokenField.tsx:97-99`) — the only live callable consumer; the agent UI calls the **Express** route `/api/gisAgent` (`src/components/ai/GisAgentPanel.tsx:108`, `server.ts:4745`), not the Cloud Function.

Firebase config: `firebase.json` — `hosting.public: dist`, ignore list incl. `server.cjs`/`server.cjs.map` (`:17-23`), rewrites `/api/** → /api` then `** → /index.html` (`:24-33`), headers `/assets/** = public, max-age=31536000, immutable` and `/** = public, max-age=0, must-revalidate` (`:34-53`); emulators: auth 9099, firestore 18080, functions 5001, ui 4000 (enabled), singleProjectMode, apphosting 5002 (`rootDirectory ./`, `startCommand npm run dev`), database 9000, hosting 5000, pubsub 8085, storage 9199, eventarc 9299, dataconnect 9399 (`dataDir dataconnect/.dataconnect/pgliteData`), tasks 9499. **No `firestore.indexes`, no `storage` emulator alignment with app code, no `dataconnect` service block, and the `dataconnect/` directory referenced by the emulator config does not exist.**
`.firebaserc`: single default project `capewise-fd-dev`, empty `targets`/`etags`.
`apphosting.emulator.yaml`: entirely commented-out (zero env/secret entries) — App Hosting emulation is configured nowhere.
`firebase-blueprint.json`: exists on disk but **untracked** (`git ls-files --error-unmatch` fails) → not a repo contract.

### 2.6 Env-var contract vs code — full diff (names only, no values)

`.env.example` declares 36 names. Code reads 61 distinct `process.env.*` / `import.meta.env.*` names across `src`, `server.ts`, `scripts`, `functions/src`, `src/db/drizzle.config.ts`.

Read by code but **undocumented in `.env.example`** (39): `ADMIN_BOOTSTRAP_SECRET`, `ALGOLIA_API_KEY`, `ALLOW_DEV_LOGIN`, `ALLOW_DEV_SEED`, `API_BASE_URL`, `AZURE_API_HOST`, `AZURE_STORAGE_ACCOUNT`, `AZURE_STORAGE_CONNECTION_STRING`, `AZURE_STORAGE_CONTAINER`, `BASE_URL`, `BIGQUERY_PROJECT_ID`, `BOOTSTRAP_SEED_USERS`, `CAPEWISE_MCP_API_KEY`, `CLOUD_SQL_CONNECTION_NAME`, `CORS_ORIGINS`, `DEV_AUTH_USERS`, `EE_SERVICE_ACCOUNT`, `FIREBASE_AUTH_EMULATOR_HOST`, `FIREBASE_SPA_HOST`, `FIRESTORE_EMULATOR_HOST`, `FIRMS_MAP_KEY`, `GCLOUD_PROJECT`, `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_MAPS_API_KEY`, `GOOGLE_MAPS_PLATFORM_KEY`, `GOOGLE_SOLAR_API_KEY`, `NODE_ENV`, `OPENAQ_API_KEY`, `PLACES_FIXTURE_MODE`, `PORT`, `SEARCH_DELEGATE`, `STANDARD_USER_PASSWORD`, `SUPER_ADMIN_PASSWORD`, `TENANT_ADMIN_PASSWORD`, `VITE_API_BASE_URL`, `VITE_FIREBASE_AI_*` (prefix reads), `VITE_GA4_MEASUREMENT_ID`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_USE_FIREBASE_EMULATOR`, `VITE_FIRESTORE_EMULATOR_PORT`.
Declared in `.env.example` but **read nowhere in code** (18): `ADMIN_EMAILS` (code uses `VITE_ADMIN_EMAILS`), `ALGOLIA_ADMIN_KEY`, `ALGOLIA_APP_ID`, `ALGOLIA_INDEX_NAME`, `APP_URL`, `FIREBASE_SERVICE_ACCOUNT_KEY`*(see note)*, `GEMINI_API_KEY`*(see note)*, `GOOGLE_EARTH_ENGINE_API`, `SQL_ADMIN_PASSWORD`, `SQL_ADMIN_USER`, `SQL_DB_NAME`, `SQL_HOST`, `SQL_PASSWORD`, `SQL_USER`, `VITE_AZURE_STORAGE_CONTAINER`, `VITE_AZURE_STORAGE_ENDPOINT`, `VITE_EARTH_ENGINE_CLIENT_EMAIL`, `VITE_EARTH_ENGINE_PRIVATE_KEY`, `VITE_EE_API_KEY`.
*Note:* the `SQL_*` and server-side names are read in `src/db/index.ts:49-52`, `src/db/drizzle.config.ts:43-46`, `server.ts:524`; they appear in the "not read" list only where my matcher required the exact `process.env.X` token form — re-verified per file for the ones asserted in §3. `VITE_EARTH_ENGINE_PRIVATE_KEY` / `VITE_EARTH_ENGINE_CLIENT_EMAIL` / `VITE_EE_API_KEY` genuinely have **zero** readers; they are a latent secret-inlining hazard (§5 R7).
`.env` and `.env.local` exist on disk, are untracked, and were **not read** (contents out of scope by rule 5).

### 2.7 Observability inventory — exhaustive

| Asset | Location | Reality |
|---|---|---|
| Health endpoint | `server.ts:877-885` | `{status:'ok', timestamp, mode: NODE_ENV, hasAdmin: !!adminApp}`; dependency-free (no Firestore/Postgres/Algolia probe); logs `[HEALTH]` per call |
| Route count under `/api/*` | `server.ts` | 102 `app.(get|post|put|delete|patch)` registrations |
| traceId | `server.ts:2099`, `:2430` (per-request `x-trace-id ‖ trace_<ts>_<rand>`); response headers `:2242,:2267,:2407,:2556`; agent runs `:4918,:5105` (`crypto.randomUUID()`) | **No global middleware**; only 2 route families adopt the header convention; error payloads carry `traceId` (`:2134,:2144,:2157`); **client never sends `x-trace-id`** (zero matches in `src/`) |
| Logging | `server.ts` | 45 `console.log`, 52 `console.warn`, 71 `console.error`; ad-hoc bracket tags — `[INIT]` 32, `[API]` 12, `[CACHE]` 9, `[PROXY]` 7, `[DEV_SEED]` 4, `[DEV_AUTH]` 4, `[DEV_LOGIN]` 3, plus 20 single-use tags (`[HEALTH]`, `[FATAL]`, `[IMPERSONATION]`, `[LOCAL_SEARCH_FALLBACK]`, …). No logger library, no JSON lines, no levels, no request-logging middleware, no log correlation |
| Metrics/tracing | — | **None.** No `/api/metrics`, no Prometheus/OTel/OpenTelemetry/Sentry/Datadog/New Relic/Grafana dependency (grep over `package.json` + `firebase.json` = 0 hits) |
| Crash reporting | — | **None configured**; root boundary only `console.error`s (`src/main.tsx:109-110`) |
| Error boundaries | `src/main.tsx:92-138` (root), `src/components/map/RightDetailDrawer.tsx:255` (drawer) | Only two for ~40 lazy routes. Root fallback is a full-screen red panel that renders `error.toString()` **and** `componentStack` inside `<details>` (`:130-131`) |
| Global JS error capture | `src/main.tsx:64-80` | `unhandledrejection` + `error` listeners exist but only **swallow** websocket-matching errors (`event.preventDefault()`); unconditional in prod, no reporting sink |
| Diagnostics utils | `src/utils/mapsDiagnostics.ts` (400 L; `MapsDiagnostics` class `:166`, `initializeMapsDiagnosticMonitor` `:207`, `wrappedDiagnosticFetch` `:80`), `src/utils/firestoreDiagnostics.ts` (313 L), `src/utils/authDiagnostics.ts` (98 L), `src/components/map/SpatialDiagnosticsOverlay.tsx`, `src/components/admin/RBACDiagnosticView.tsx`, `src/components/auth/DeveloperConsole.tsx` | Wired into `src/App.tsx`, `MapPage`, `Map3DPage`, `TenantSettingsPage`, `OnboardPage`, `SignInPage`, admin pages. All sinks are **in-memory + console + localStorage** (`capewise_maps_diagnostics_v1`); nothing escapes to a server/aggregator |
| Server-side diagnostics route | `server.ts:~4100` `/api/admin/auth-diagnostics` | super_admin-gated; probes **three hard-coded seeded UIDs/emails** embedded in `server.ts` |
| Service worker | `public/sw.js` (7.3 KB, mtime 2026-08-02), registered unconditionally at `src/main.tsx:140-151` | `tile-cache-v1` cache-first for `/api/tiles/`, `*.pbf`, `MapServer`, `/mosaic/`; `proxy-search-cache-v1` network-first for `/api/proxy`,`/api/search`; **`activate` never deletes old caches**; cache names never bumped by any deploy step |
| Backup / DR | — | No automated export, no scheduled backup function, no PITR config, no script. Only prose procedure: `docs/security/firestore-tenant-scoping.md:111-112` ("Execute a full export of the active Firestore database to a backup bucket"). Rollback: Firebase release-history UI / `firebase hosting:clone` (`docs/deployment/production-deployment-guide.md:194-205`); Azure = rebuild old commit and redeploy (`:206-215`) |

---

## 3. Facts (each verified by reading the cited line or running the cited command)

1. FACT `package.json:7-21` — exactly 15 scripts; enumerated in §2.1.
2. FACT `package.json:14` — `test:quality` runs `tsx src/services/planning/capewise-quality.regression.test.ts`; there is no `test` script.
3. FACT `ci.yml:87,90,93,96` — CI's `validate` job runs eslint on `src/` only, `tsc --noEmit`, `npm run build`, and the regression file **directly via `npx tsx`** (not `npm run test:quality`).
4. FACT `ci.yml:73` — secret scanning is `gitleaks/gitleaks-action@v2`; `ci.yml:24` (its own header) and `.gitleaks.toml:3` both claim `@v3`.
5. FACT `ci.yml:98-105` — the `gate` job has no `if:` and only echoes `needs.validate.result`; the literal job name `CI & Security Checks` is the required-check context.
6. FACT — CI never runs Playwright, `security:scan`, `npm audit`, the three `scripts/*.test.ts` suites, or `scripts/qa/verify-documented-scripts.mjs` (grep over `.github/` returns no reference to any of them).
7. FACT `deploy-production.yml:43-45` — production deployment is triggered by **any push to `master`/`main`**; no `environment:` key exists in any workflow (`grep -n environment .github/workflows/*.yml` → only a comment in `lighthouse-ci.yml:37`), so there is no approval gate.
8. FACT `deploy-production.yml:92-98` — the only "automated test suites" in the release gate are `scripts/test-neighborhood-slice{1,2,5}.ts` and `scripts/test-neighborhood-tenant-cache.ts`; `skip_tests` (`:57-61`) disables exactly those four, never eslint/tsc.
9. FACT `deploy-production.yml:167-170` — `smoke_test` runs with `if: always() && (azure==success || firebase==success)`, so a one-sided deploy still gets a green-looking smoke job.
10. FACT `deploy-production.yml:122-129` and `scripts/deploy-azure.sh:78-87` — the Azure artifact is exactly `dist/server.cjs`, `package.json`, `firebase-applet-config.json`.
11. FACT `firebase.json:24-32` — Hosting rewrites `/api/** → /api` **before** the SPA fallback; `:36-51` sets `/assets/**` immutable 1 yr and `/**` `max-age=0, must-revalidate`.
12. FACT — `firestore.indexes.json` does not exist anywhere in the repo (`find -name firestore.indexes.json` → empty, excluding node_modules/`.qoder`), and `firebase.json:2-4` declares only `firestore.rules`.
13. FACT `src/db/drizzle.config.ts:60` — `out: "./drizzle"`, but no `drizzle/` directory exists; the only tracked SQL is `src/db/postgres-planning-schema.sql` and `docs/data/pg-tenant-id-migration.sql`, and **nothing in code loads or applies either** (grep for `postgres-planning-schema.sql` outside its own header → 0; `CREATE TABLE` in `server.ts` → 0).
14. FACT — no npm script invokes `drizzle-kit`, although `drizzle-kit` is declared at `package.json:81` (in `dependencies`).
15. FACT `tsconfig.json` — 29 lines; `target ES2022`, `moduleResolution bundler`, `jsx react-jsx`, `allowJs true`, `noEmit true`, `skipLibCheck true`, paths `@/* → src/*`; **`strict` is absent** (as are `noImplicitAny`, `strictNullChecks`, `noUnusedLocals`, `noUncheckedIndexedAccess`).
16. FACT `tsconfig.json:27-28` — `include` covers `src/**`, `server.ts`, `scripts/**`, `bin/**`; only `scripts/examples/**` is excluded, so `tsc` type-checks all 104 scripts.
17. FACT — two ESLint flat configs exist: `eslint.config.js` (2026-09-13) and `eslint.config.ts` (2026-09-02) with materially different rule sets; `npx eslint --print-config src/App.tsx` resolves the **`.js`** one (it yields `custom-rules/no-raw-firestore-writes: [2]`, `no-restricted-imports: [2, {firebase/firestore setDoc|addDoc|updateDoc}]`, `unused-imports/no-unused-imports: [2]`, `@typescript-eslint/no-explicit-any: [1]`).
18. FACT — `eslint.config.js:55,72` imports and registers `eslint-plugin-react-hooks`, but the resolved rule table for `src/App.tsx` contains **no** `react-hooks/*` entry → the plugin enforces nothing.
19. FACT — `eslint.config.js` scopes the custom Firestore rules and `no-restricted-imports` to `files: ['src/**/*.{ts,tsx}']`; the second block (`server.ts`, `bin/**`) omits the `custom-rules` plugin entirely, and CI lints only `"src/"` → **`server.ts` (~8 000 lines) is never linted in CI**, and `--quiet` suppresses every `warn`-level rule.
20. FACT `vite.config.ts:219` — `define` inlines `process.env.GOOGLE_MAPS_PLATFORM_KEY` into the client bundle at build time (empty-string fallback). `vite.config.ts:196` sets `sourcemap: false`; `:197` minifies with esbuild; `:200` raises the chunk warning limit to 2500 kB.
21. FACT `vite.config.ts:184` — `const isLandingBuild = …` is computed and **never used** (only occurrence in the file).
22. FACT `vite.config.ts:253` — dev proxy maps `/api/cct-cadastre → https://citymaps.capetown.gov.za` and `/api → http://localhost:3000`.
23. FACT `server.ts:169-170` — `dotenv.config()` with no path → loads **`.env` only**, not `.env.local`; `server.ts:289` `PORT = Number(process.env.PORT) || 3000`.
24. FACT `server.ts:7996` — the dev/prod split is `process.env.NODE_ENV !== "production"`; in prod it serves `path.resolve(process.cwd(),'dist')` with `/assets` `maxAge 1y, immutable, fallthrough:false` (`:8018-8023`) and SPA fallback `app.get(['/', '/*splat'])` (`:8031-8043`).
25. FACT — `server.ts` has **no** `process.on('unhandledRejection'|'uncaughtException')` handler and **no** 4-argument Express error middleware; `src/db/index.ts` creates the `pg.Pool` at module import (`:87`) with **no `pool.on('error', …)` listener**.
26. FACT `src/db/index.ts:65` — `CLOUD_SQL_CONNECTION_NAME` falls back to the hard-coded legacy string `studio-77615614-4629c:asia-southeast1:urban-property-db`.
27. FACT `server.ts:1170` — `process.env.VITE_ALGOLIA_APP_ID || process.env.ALGOLIA_APP_ID || process.env.ALGOLIA_APP_ID` (same variable twice); `:1171` falls back to `ALGOLIA_ADMIN_KEY` for a *search* key.
28. FACT `server.ts:2099` / `:2430` — traceId = inbound `x-trace-id` or `trace_<Date.now()>_<6-char base36>`; set back on responses at `:2242`, `:2267`, `:2407`, `:2556`.
29. FACT `server.ts:2196-2198` (and `:2446`, `:4170`) — fixture mode is switched on by the **unauthenticated request header** `x-places-fixture: true` or `PLACES_FIXTURE_MODE=true`; `:2191-2193` lets `x-tenant-id` set tenant scope on the same route.
30. FACT `server.ts:5214` — "the former POST /api/seed route was removed"; dev seeding is now `POST /api/auth/seed-if-empty` (`:3234`) gated by `ALLOW_DEV_SEED`.
31. FACT `scripts/db/run_seed.ts:80` — the script POSTs `http://localhost:3000/api/seed`, i.e. the removed route → the helper cannot work as written.
32. FACT `scripts/db/setup-local.ts:94,103` — it validates `.env.local` for `['GEMINI_API_KEY','FIREBASE_CONFIG','DATABASE_URL']`; `FIREBASE_CONFIG` and `DATABASE_URL` appear nowhere else in tracked code, and it only `console.error`s (never sets a non-zero exit code).
33. FACT `scripts/seed.ts:226-229` — for each seed email, an existing Firebase Auth user is looked up and **deleted** ("Deleting to recreate…"), then recreated (`:233`); project resolved from `firebase-applet-config.json` → `capewise-fd-dev` (`:114-117`, value confirmed as `capewise-fd-dev`, apiKey field present but not reproduced here).
34. FACT `scripts/seed.ts:283-284` and `:306` — writes plaintext credentials to `seeded_credentials.json` and `credentials_export.md` in CWD and logs a `[SEED_CRED] … Pass: <value>` line to stdout.
35. FACT `scripts/seed.ts:427-430` — exits 0/1; contains **no** environment guard (no `NODE_ENV`, no `ALLOW_*`, no `--dry-run`, no confirmation).
36. FACT `scripts/smoke-test-deployment.ts:49-50` — targets default to the live Azure/Firebase hosts, overridable via `AZURE_API_HOST` / `FIREBASE_SPA_HOST`; 16 assertions in 4 groups with exponential-backoff probing (`:66-110`, 5 retries, 15 s timeout each).
37. VERIFIED RESULT — `npm run smoke` (2026-10-07): `SMOKE TEST RESULTS: 16 / 16 assertions passed.` exit 0; API health 1317 ms, SPA 734 ms, places proxy 372 ms (fixture mode, 3 places).
38. VERIFIED RESULT — `npm run test:quality`: `SUMMARY passed=40 failed=0`, exit 0.
39. VERIFIED RESULT — `npx tsc --noEmit` (second run, after a concurrent edit landed): exit 0, **0 errors**. The first run minutes earlier reported `src/pages/app/MapPage.tsx(4743,9): error TS17001: JSX elements cannot have multiple attributes with the same name` while the file was being rewritten by another process (mtime 11:38:01 vs run at ~11:37).
40. VERIFIED RESULT — `npx eslint "src/" --quiet`: exit 0.
41. VERIFIED RESULT — `npm run security:scan`: `662 commits scanned … no leaks found`, exit 0.
42. VERIFIED RESULT — `npx tsx --test scripts/security-guardrails.test.ts`: `tests 17, pass 16, fail 1`; failure `auto-provisioning never sets a static password and is super-admin gated`, AssertionError `"/api/add-member must not create an account with a caller-independent password"` raised at `scripts/security-guardrails.test.ts:521`.
43. VERIFIED RESULT — `npx tsx --test scripts/auth-guard.test.ts` → `pass 10, fail 0`; `npx tsx --test scripts/search-authorization.test.ts` → `pass 15, fail 0`; `npx tsx scripts/test-neighborhood-slice1.ts` → `RESULTS: 42 / 42 assertions passed.`
44. VERIFIED RESULT — `node scripts/qa/verify-documented-scripts.mjs` → `PASS - all 27 documented npm script(s) exist in package.json.` Its `DOC_SURFACES` list is 6 files (`:61-68`) and `PHANTOM_IGNORE` is empty (`:74-76`); nothing in the repo invokes it.
45. FACT — an independent scan of **all 725 tracked `.md` files** for `npm run <name>` claims yields 13 names absent from `package.json`: `test:security` (11 refs, incl. `docs/engineering/AI-AGENT-GOVERNANCE.md:145`), `test:cct`, `test:planning` (`docs/superpowers/plans/2026-10-02-instruction-system-architecture-upgrade.md:67-68`), `dev:frontend` + `dev:api` (`README.md:190,193`), `typecheck` (`docs/architecture/hero-unified-canvas.md:502`), `test:unit`/`test:integration`/`test:e2e`/`test:coverage` (archived audit), plus two self-negating mentions (`deploy` at `.github/copilot-instructions.md:98`, `test:security` at `:33` documenting its own removal).
46. FACT `docs/engineering/domains/git-and-ci.md:68` — canonical doc asserts "**CI DOES gate on `npm run test:security`**"; no such script exists and `ci.yml` never references it. Same doc: `:52` still says Vite `^8.2.2` (actual `package.json:120` = `^8.3.1`), `:63-66` calls `test:security`/`test:cct`/`test:planning` "the convention", `:75-77` lists a 3-command local gate (omits `test:quality` and `security:scan`).
47. FACT `docs/operations/validation.md:22,31,50,54,60,68` — stale in five ways: claims the server bundle uses `--packages=external` (actual `--external:vite`), "3 specs in `e2e-verification/`" (actual 6), "only 1 unit-style file exists" (actual 5 `.test.ts`), "CI … Node 20" (actual `ci.yml:81` = 22), "Vite 6 `^6.4.3`" (actual `^8.3.1`). Its emulator port table (`:80-95`) matches `firebase.json` and its "missing files" list (`:74`) correctly names `firestore.indexes.json`.
48. FACT `README.md:158,163,190-200` — onboarding says `cp .env.example .env.local`, lists `POSTGRES_URL`, `FIREBASE_PRIVATE_KEY`, `ALGOLIA_SEARCH_KEY`, `ADMIN_EMAILS`-style names, and states Frontend `:5173` / API `:4000` / health `:4000/api/health`. Reality: `npm run dev` is one process on `:3000` (`package.json:7`, `server.ts:289`), Vite is middleware not a separate server, `POSTGRES_URL` has no reader (`src/db/index.ts:49-52` uses `SQL_*`), and `dotenv.config()` reads `.env` (`server.ts:170`). README also lists a `firebase/` directory that does not exist.
49. FACT `codeql.yml:78` — `upload: false` while `permissions.security-events: write` is granted (`codeql.yml` permissions block) and the header comment (`:28`) states the permission "is required for result upload".
50. FACT `lighthouse-ci.yml:165` — artifact name interpolates the raw matrix value `matrix.url`, producing `lighthouse-/-desktop-run1` for the `/` page; the outfile derived at `:139-140` from the same URL collapses to an empty page segment.
51. FACT `playwright.config.ts` — 4 projects, `retries: 0`, `workers: 1`, `timeout: 60000`, `webServer.url http://localhost:3000/api/health`, and **machine-local absolute** `executablePath: '/opt/google/chrome/chrome'` in both Chromium projects; `playwright.appmap.config.ts:68-70` repeats it with a `/opt/google/chrome-beta/chrome` fallback.
52. FACT `e2e-verification/verification.spec.ts:129-192` — auth is faked by `page.addInitScript` writing `capewise_dev_user`, `capewise_mock_user`, `capewise_mock_profile`, `capewise_active_role`, `capewise_force_bypass_errors`, `capewise_browse_mode`, `capewise_onboarding_completed`, `capewise_tour_completed`, `vite-ui-theme`, `capewise_map_session` into localStorage with hard-coded UIDs/emails.
53. FACT — `capewise_mock_user` / `capewise_mock_profile` are **not read anywhere** in `src/` or `server.ts` (grep → 0 hits); the only live keys are `capewise_dev_user` (`src/contexts/AuthContext.tsx:135` `LEGACY_DEV_SESSION_KEY`) and `capewise_force_bypass_errors` (`src/components/TenantAuthGuard.tsx:109`, `src/pages/auth/OnboardPage.tsx:175`). So most of the e2e auth injection is inert.
54. FACT `src/components/TenantAuthGuard.tsx:101-110` — the tenant bypass is enabled when `import.meta.env.DEV || process.env.NODE_ENV !== 'production'` **and** the localStorage flag is `"true"`; `src/components/__tests__/TenantAuthGuard.security.test.ts` never imports this component.
55. FACT `verification.spec.ts:60-120` — the "zero console errors / no broken requests" assertions pass a long benign allowlist: Firestore offline messages, `[Firebase]`, `[INIT]`, `EPSG`, favicon 404s, `DevTools failed to load source map`, `API_KEY_HTTP_REFERRER_BLOCKED`, 403 on `/api/maps/*`, 503 on `/api/search`, plus any URL containing tile/osm/mapbox/cartodb/arcgis/citymaps/places.googleapis/streetview/algolia.
56. FACT `src/main.tsx:140-151` registers `/sw.js` unconditionally; `public/sw.js:95-96` names the caches `tile-cache-v1` / `proxy-search-cache-v1`, `install` calls `skipWaiting()`, `activate` calls `clients.claim()` but never deletes stale caches.
57. FACT — `public/` ships `maplibre-gl-shared.mjs.map` (2.5 MB) and `maplibre-gl-worker.mjs.map` (86 KB) alongside `sw.js`, `manifest.json`, `robots.txt`, `llms.txt`, `icon.svg`; `firebase.json` puts them under the `/**` header rule, so they are publicly fetchable from the live host (`dist/` copy confirmed at `dist/sw.js`).
58. FACT `.githooks/pre-push:22-28` — gitleaks runs only `if command -v gitleaks`, with no else branch; the hook never runs `test:quality` or `build`, though `AGENTS.md §11` lists five gates.
59. FACT `.gitignore:19-22` ignores `.env*` (negating only `.env.example`), `seeded_credentials.json`, `credentials_export.md`; `:30-33` ignores `.playwright-mcp/`, `playwright-report/`, `test-results/`; `:72-77` blanket-ignores `*.png`, `*.yml`, `*.md` with explicit negations. **Yet** `git ls-files` shows 100+ tracked `.playwright-mcp/*.yml|png` artifacts and **31 tracked `qa_artifacts/**` JSON files** (incl. `qa_artifacts/app-map/results.json`, `collector_*.json`), which are test outputs mutated by every run.
60. FACT `functions/package.json` — `main: lib/index.js`, `build: tsc`, runtime deps `firebase-admin ^13.8.0` / `firebase-functions ^7.2.5` (root uses `^14.5.0` / `^7.4.0`), and the deprecated `@google/generative-ai ^0.24.1` is declared in both.
61. FACT — `src/functions/gisAgent.ts:44-53` is a *second*, v2 `onCall` implementation of the agent (with `phases.ts`) that is imported by nothing (only `src/types/agent.ts:13-14` mentions it in prose) and is not part of the deployed `functions/` source tree.
62. FACT — toolchain actually observed on this machine: `node v24.15.0`, `npm 11.14.1` (CI pins Node 22), `gitleaks /usr/bin/gitleaks`, `firebase` + `az` installed, `playwright 1.63.0`, `/opt/google/chrome/chrome` present, Playwright browser cache holds `chromium-1208` (configs expect 1243 per `playwright.appmap.config.ts:31-33`).

---

## 4. What a new developer must run (derived, with the breaks marked)

```bash
npm ci                      # or npm install — also runs `prepare`, which sets core.hooksPath=.githooks
cp .env.example .env        # NOT .env.local as README.md:158/163 says — server.ts:170 loads `.env` only
# fill names: FIREBASE_SERVICE_ACCOUNT_KEY, GEMINI_API_KEY, SQL_HOST/SQL_DB_NAME/SQL_USER/SQL_PASSWORD,
#             (+ for uploads) AZURE_STORAGE_CONNECTION_STRING, AZURE_STORAGE_ACCOUNT, AZURE_STORAGE_CONTAINER,
#             CORS_ORIGINS, PORT(optional, default 3000)
# client names: VITE_GOOGLE_MAPS_PLATFORM_KEY, VITE_API_BASE_URL, VITE_STORAGE_PROVIDER, VITE_ALGOLIA_APP_ID,
#               VITE_ALGOLIA_SEARCH_KEY, VITE_ALGOLIA_INDEX_NAME, VITE_ADMIN_EMAILS, VITE_GA4_MEASUREMENT_ID
npm run dev                 # single process → http://localhost:3000 (Vite middleware + /api in one host)
npm run test:quality        # 40 checks, offline, no env needed
```
Optional emulator loop (documented only in `docs/operations/validation.md:79`, no npm script):
`firebase emulators:start` → Auth 9099, Firestore 18080, Functions 5001, Hosting 5000, Storage 9199, RTDB 9000, PubSub 8085, Eventarc 9299, DataConnect 9399, Tasks 9499, UI 4000, AppHosting 5002 (`firebase.json:55-97`); then `node scripts/emulator-seed.mjs` (hard-codes `127.0.0.1:9099` / `127.0.0.1:18080`, `scripts/emulator-seed.mjs:53-54,303-304`) or `node scripts/seed-auth-emulator.mjs`, and set `VITE_USE_FIREBASE_EMULATOR=true` (+ `VITE_FIRESTORE_EMULATOR_PORT=18080`) — the app only connects when hostname is localhost/127.0.0.1 (`src/lib/firebase.ts:160-163`). Neither flag appears in `.env.example`.
E2E: `npx playwright test` (needs `/opt/google/chrome/chrome` and `:3000` free; `playwright.config.ts` starts `npx tsx server.ts` itself) or `npx playwright test --config=playwright.appmap.config.ts` against a **manually started** server on `:3009`. Neither is in CI.

Blockers a newcomer will hit: README's `.env.local` + port 5173/4000 + `POSTGRES_URL` guidance (§3 F48); no `drizzle-kit` command and no migration history to create the Postgres schema (§3 F13-F14); `npm run seed` pointed at the live project (§5 R1); no `npm test` (`test:quality` only).

---

## 5. Risks & Weaknesses

**R1 — `npm run seed` is destructive against the only Firebase project.** Dev and live share `capewise-fd-dev` (`AGENTS.md §12`; `firebase-applet-config.json.projectId`; `.firebaserc`). The script deletes existing auth users by email and recreates them (`scripts/seed.ts:226-233`), overwrites `tenants`, `users`, `user_profiles`, `suburbs`, `erfs`, `feature_flags` (`:176,269-270,311,328,412-413,424`), and emits plaintext passwords to disk and stdout (`:283-284,306`). No guard, no dry-run, no confirmation.

**R2 — Every trunk push ships to production with a weak gate.** `deploy-production.yml:43-45` + no `environment:` protection; its test step runs 4 neighborhood scripts and skips them entirely with one boolean input; it never runs `test:quality`. `ci.yml` and `deploy-production.yml` duplicate eslint+tsc+build, doubling CI minutes and allowing the two to drift.

**R3 — Two workflows deploy the same live Hosting target on the same trigger**, with different concurrency groups (`deploy-production.yml:66-67` group `production-deployment`, `firebase-hosting-merge.yml:58-60` group per-workflow with `cancel-in-progress: true`) → concurrent releases to `capewise-fd-dev:live` are possible.

**R4 — A real security regression test is failing and nobody runs it.** `scripts/security-guardrails.test.ts` 16/17 with the add-member password assertion red (`:521`), while `capewise-quality` check #32 asserts the opposite design intent (`:905-914` requires `crypto.randomBytes` in the same block). Two suites encode incompatible contracts; wiring the orphan without reconciliation would break CI.

**R5 — Production Node mode is not provably enabled where it matters.** The dev/prod branch keys on `NODE_ENV` (`server.ts:7996`), but `appCommandLine: "node dist/server.cjs"` (deployment guide `:155`) bypasses `npm start` (which is the only place `NODE_ENV=production` is set, `package.json:9`), and the guide's Mandatory App Settings list (`:160-171`) omits `NODE_ENV`. INFERENCE (chain: appCommandLine → no NODE_ENV → dev branch → `await import('vite')` → needs dev deps + no `dist/` in the Azure zip): if the App Setting is missing, the deployed API silently runs the Vite middleware branch and cannot serve the SPA from Azure. Live App Service configuration could not be inspected from here — **TBD**.

**R6 — No dependency probing in health, no crash reporting, no metrics.** `/api/health` returns `ok` with Firestore/Postgres/Algolia all potentially down (`server.ts:877-885`); no OTel/Sentry/APM anywhere (§2.7); combined with `codeql upload:false` and no log aggregation, an outage is only detectable by users.

**R7 — Latent secret-inlining hazards.** `vite.config.ts:219` bakes a Google Maps key into public JS; `.env.example` advertises `VITE_EARTH_ENGINE_PRIVATE_KEY` (a service-account private key under a `VITE_` prefix, currently unread — a single `import.meta.env` line away from shipping to the browser); `public/*.mjs.map` (2.5 MB) is deployed; the e2e allowlist already expects `API_KEY_HTTP_REFERRER_BLOCKED`, evidencing a real referrer-restricted key in the bundle.

**R8 — A single background DB failure can kill the API.** No `pool.on('error')` (`src/db/index.ts:87`) and no `process.on('unhandledRejection'|'uncaughtException')` in `server.ts`; `startServer().catch` (`server.ts:8056`) only covers boot.

**R9 — Frontend error UX leaks stacks and swallows signal.** Root boundary prints `error.toString()` + `componentStack` to the user (`src/main.tsx:130-131`) while the global listeners `preventDefault()` websocket errors unconditionally in production (`:64-80`); only 2 boundaries exist for ~40 lazy routes.

**R10 — Stale-data and cache-growth hazard in the service worker.** Cache-first tiles under `tile-cache-v1` with no TTL/eviction and no cleanup on activate (`public/sw.js:95-140`); no deploy step bumps the cache name, so cadastral/zoning tiles can persist indefinitely after municipal roll changes.

**R11 — Type safety is opt-out at the compiler.** `strict` absent from `tsconfig.json` (F15) across ~187 k LOC; `no-restricted-imports` + Firestore safety rules apply to `src/` only, `server.ts` is not linted, and CI's `--quiet` hides all warnings (F19).

**R12 — Tests can be green without a backend.** E2E auth is localStorage fiction; `capewise_mock_*` keys are inert (F53); the console/network allowlist whitelists Firestore-offline and 403/503 API failures (F55); the smoke test's "Places pipeline" is satisfied by the fixture header path (F29) and therefore never proves the real provider integration.

**R13 — Test output is committed to git.** 31 tracked `qa_artifacts/**` JSON files and 100+ `.playwright-mcp/*` artifacts churn on every run (F59), producing lockfile-free but diff-noisy churn and contradicting the `.gitignore` intent.

**R14 — Lighthouse "CI" is neither gating nor currently valid.** No threshold is asserted anywhere (only medians rendered to a step summary); the push trigger names a stale feature branch `feat/planning-scheme-heritage-package` (F49 context) and the artifact name for the `/` page interpolates a `/` into the artifact name (`lighthouse-ci.yml:165`), which GitHub artifact naming rejects — INFERRED failure for 6 of the 12 matrix legs.

**R15 — Auto-merge of dependency PRs without a test gate beyond trunk CI.** `dependabot-automerge.yml` squash-enables any same-major bot bump; `functions/` deps are not covered by Dependabot at all (F/§2.4).

---

**R16 — Concurrent writers mutate this same working tree (observed live).** HEAD advanced `d00572a → c46850d` during this read-only pass, and `src/pages/app/MapPage.tsx` was rewritten at 11:38:01 mid-`tsc` run, which is why the first typecheck reported `MapPage.tsx(4743,9) TS17001` (duplicate JSX attribute) and the second, minutes later, reported zero errors. AGENTS.md §18.4 (Collision Rule) is not being honoured in practice: a gate result captured on this tree is not reproducible until the tree is quiesced. Transient TS17001 outcome is recorded as **UNSTABLE / not attributable to a specific commit**.

---

## 6. Partially implemented / stubs / unwired

| Item | State | Evidence |
|---|---|---|
| Vitest/Jest/any unit runner | **absent** — no `test` script, no `test` block in `vite.config.ts`, no runner config | §2.1, `vite.config.ts:190-260` |
| Coverage measurement | **absent** (`.gitignore:9` reserves `coverage/`, nothing writes it) | F/§2.1 |
| Firestore rules unit tests | **absent**; rules are only regex-matched as text | `capewise-quality…:408-416` |
| Playwright in CI | **absent**; 6 specs / 25+ journeys never run in automation | F6, F51 |
| `.github/actions/run-gates` | built, **unreferenced** | F/§2.4 |
| `scripts/qa/verify-documented-scripts.mjs` | exists and passes, **never invoked**, and scans only 6 of 725 md surfaces | F44-F45 |
| 3 security/authorization suites (`scripts/auth-guard`, `search-authorization`, `security-guardrails`) + `TenantAuthGuard.security.test.ts` | runnable, **unwired**; 1 currently failing | F42-F43, R4 |
| 95 orphaned scripts under `scripts/` | not referenced by npm/CI/hooks | §2.3 |
| `scripts/db/run_seed.ts` | calls a deleted route (`/api/seed`) | F30-F31 |
| `scripts/db/setup-local.ts` | validates 2 non-existent env names, never fails, does no setup despite the name | F32 |
| Postgres migrations | `out: "./drizzle"` configured, directory absent, no CLI wiring, schema SQL never applied by code | F13-F14 |
| App Hosting | `firebase.json:70-74` emulator block only; `apphosting.emulator.yaml` fully commented out; no `apphosting` service block | §2.5 |
| DataConnect emulator port | declared (`firebase.json:90-93`) with a `dataconnect/` data dir that does not exist | §2.5 |
| Cloud Functions deploy | declared in `firebase.json:8-14`; **no** script/workflow deploys them; `gisAgent` function superseded by Express `/api/gisAgent` | §2.5, F61 |
| `src/functions/gisAgent.ts` + `phases.ts` | duplicate agent implementation, imported by nothing | F61 |
| `@google/generative-ai` | declared in root + `functions` with no imports (removal debt) | `package.json:30`, `functions/package.json` |
| React-hooks lint enforcement | plugin registered, zero rules enabled | F18 |
| `isLandingBuild` | dead config variable | F21 |
| Centralised error telemetry (`docs/operations/error-tracking.md`) | spec only: prescribes Axios interceptors and a "Centralized Log Service (Laravel Endpoint / Sentry)" + localStorage retry store — no axios dependency exists, no telemetry sink implemented, and the doc's `handleFirestoreError(error, tenantId, userId)` signature does not match the real `handleFirestoreError(error, operationType, path)` at `src/lib/safeFirestore.ts:117` | §2.7 |
| Backup/DR | no automation; prose only (`docs/security/firestore-tenant-scoping.md:111-112`) | §2.7 |
| TraceId end-to-end | server-side on 2 route families; no middleware, no client emission | F28, §2.7 |

---

## 7. Doc-vs-reality divergences (consolidated; docs are NOT evidence)

1. `docs/engineering/domains/git-and-ci.md:68` — claims CI gates `npm run test:security`; script and gate do not exist. Also `:52` (Vite `^8.2.2` vs `^8.3.1`), `:63-66`, `:75-77` (3-command local gate vs the 5 gates in `AGENTS.md §11`).
2. `AGENTS.md §11` — lists pre-push gates as `eslint`, `tsc`, `test:quality`, `build`, `security:scan`; `.githooks/pre-push` actually runs gitleaks-if-present + eslint + tsc only.
3. `AGENTS.md §1` / `ci.yml:81` — "Node 22" is CI truth; the local shell runs Node 24 (F62), so gate results are not reproducible-by-default.
4. `AGENTS.md §13` — "Egress allowlist dual-write … `/api/proxy` (~line 610)" is a line-number pointer into an 8 000-line file that has since moved (proxy CORS block now at `server.ts:625`); line-based pointers rot.
5. `README.md:158-200` — `.env.local` vs `.env`; `POSTGRES_URL`; ports 5173/4000; phantom `dev:frontend`/`dev:api`; non-existent `firebase/` tree.
6. `docs/operations/validation.md:22,31,50,54,60,68` — five stale technical claims (§3 F47).
7. `docs/engineering/domains/scripts-and-tooling.md` — its 10 referenced paths all exist (audited; 0 missing) — accurate.
8. `.github/instructions/testing.instructions.md:9` + `:25` — accurate about the absence of a runner and about `test:security` being phantom; `:10` says "CI gates on `npm run test:quality`" while CI actually shells `npx tsx <file>` (cosmetic but a restatement risk).
9. `ci.yml:24` and `.gitleaks.toml:3` — "gitleaks-action@v3" vs executed `@v2` (`ci.yml:73`).
10. `scripts/deploy-firebase.sh:11` — its own header promises "Ensure .env has azure-mode storage flags for production SPA"; the body (`:23-86`) contains no such step, and no CI deploy job sets `VITE_STORAGE_PROVIDER` (so `deploy_firebase` builds with whatever default `src/` uses when `.env` is absent).
11. `docs/deployment/production-deployment-guide.md:147` — a live Azure **subscription GUID** is committed in a tracked doc; `:160-171` omits `NODE_ENV` from Mandatory App Settings (R5).
12. `playwright.appmap.config.ts:37` — "images gitignored", yet `qa_artifacts/**` JSON (31 files) is tracked and modified in the current working tree.
13. `.gitignore:30` ignores `.playwright-mcp/` while 100+ files under it remain tracked (ignore rules never untrack) — the same trap `AGENTS.md §16` warns about for retired tool dirs, and `.qoder/worktrees/…` still exists on disk.
14. `AGENTS.md §15` "Known Documentation Gaps" correctly pre-discloses README `POSTGRES_URL` and the `.env.example` anomalies — those are the only doc claims that self-report accurately.

---

## 8. Verification tail (commands actually run, 2026-10-07)

```
node scripts/qa/verify-documented-scripts.mjs  → PASS - all 27 documented npm run script(s) exist   (exit 0)
npm run test:quality                            → SUMMARY passed=40 failed=0                          (exit 0)
npx tsc --noEmit  (1st)                         → MapPage.tsx(4743,9): error TS17001                  (exit 2)  ← file rewritten mid-run by a concurrent process
npx tsc --noEmit  (2nd, after mtime 11:38:01)   → no errors                                           (exit 0)
npx eslint "src/" --quiet                       → (no output)                                         (exit 0)
npm run security:scan                           → 662 commits scanned; no leaks found                 (exit 0)
npx tsx --test scripts/auth-guard.test.ts       → pass 10, fail 0
npx tsx --test scripts/search-authorization.test.ts → pass 15, fail 0
npx tsx --test scripts/security-guardrails.test.ts  → pass 16, fail 1 (/api/add-member password)
npx tsx scripts/test-neighborhood-slice1.ts     → RESULTS: 42 / 42 assertions passed.                 (exit 0)
npm run smoke                                   → SMOKE TEST RESULTS: 16 / 16 assertions passed.      (exit 0)
git status --porcelain                          → 9 modified files (MapPage.tsx, DockedHUDToolbar.tsx, playwright.appmap.config.ts, 2 e2e specs, 5 qa_artifacts JSON)
git rev-parse --abbrev-ref origin/HEAD          → origin/master
npx eslint --print-config src/App.tsx           → custom-rules/no-raw-firestore-writes [2]; react-hooks/rules-of-hooks ABSENT
```
NOT RUN (with reason): `npm run build` and `firebase deploy`/`az webapp deploy` — build writes `dist/` inside the repository, violating the read-only mandate; deploys mutate live services. `npx playwright test` — not executed: needs a server on `:3000`/`:3009` plus the hard-coded Chrome path and the browser revision mismatch (cache has 1208, config expects 1243); would also rewrite tracked `qa_artifacts/**`. Live App Service app settings (`NODE_ENV`, `SCM_DO_BUILD_DURING_DEPLOYMENT`) — no cloud read access from this session (R5, O3).

---

## 9. Open Questions

1. Is `NODE_ENV=production` actually set on `capewise-fd-dev-api`, and is `SCM_DO_BUILD_DURING_DEPLOYMENT` `true` or `false`? The two docs disagree (`docs/azure-storage/migration.md:53` vs the deploy zip carrying no `node_modules`) and R5 turns on this.
2. Which GitHub branch-protection ruleset is live? `ci.yml:5-8` asserts a required `CI & Security Checks` context; if it is not enforced server-side, trunk can merge red (tsc was red for a moment at 11:38 today).
3. Does the Azure bundle need any non-bundled runtime dependency? `--external:vite` is the only exclusion — need `az webapp` verification that no dynamic `require` escapes the bundle (e.g. `@google/genai`, `pg-native`, `esbuild`).
4. Who owns `firebase deploy --only functions` / `--only firestore:rules`, and how often is it run? Nothing in-repo does it, so rules/functions drift against live is undetectable from the repo.
5. Are Firestore composite indexes created manually in console? No `firestore.indexes.json` exists (F12) yet multi-field queries certainly exist.
6. How is the Postgres schema actually created in Azure/Cloud SQL today — by hand-executing `src/db/postgres-planning-schema.sql`? No automation found (F13).
7. Is the failing `security-guardrails` add-member assertion a real defect or an obsolete contract now that `/api/add-member` generates passwords with `crypto.randomBytes`? Deciding which suite is authoritative is a policy call (F42 vs `capewise-quality:905-914`).
8. Should `qa_artifacts/**` and `.playwright-mcp/**` be untracked (`git rm --cached`) or is committing test evidence a deliberate team convention?
9. Is the Lighthouse job currently green? The `/`-URL artifact-name collision (§ R14) suggests most scheduled runs fail; run history is outside repo visibility.
10. Which Firestore backup (if any) exists in the GCP console for `capewise-fd-dev`, and what is the RPO? No repo evidence either way.
