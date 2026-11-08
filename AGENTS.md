# CapeWise — AI Agent Handbook (`AGENTS.md`)

Compact contract for agents working on this repo. Precedence: user instruction > this file > canonical docs (`docs/engineering/`, `docs/ai/gemini-integration.md`) > nested `AGENTS.md` > adapters. Adapters compress; they never extend.

## Stack (verified against `package.json`)

- React 19 + Vite `^8.3.5` + Tailwind CSS v4 (`@theme` in `src/index.css`)
- MapLibre GL `^6.15`, Turf.js, `@vis.gl/react-google-maps`, React Router 8, Zustand
- Express 5 (`server.ts`), Firebase Auth + Firestore (dev), PostgreSQL via Drizzle (`src/db`), Azure Blob (prod uploads)
- npm + `package-lock.json` only — never pnpm/yarn. Node 22 in CI.

## Exact commands

- `npm run dev` — `tsx server.ts`; Vite middleware mounted inside Express (no separate dev server). HMR port follows `PORT`/`CLIENT_PORT`.
- `npm run build` — `vite build` + esbuild server bundle → `dist/`
- `npm run start` — `NODE_ENV=production node dist/server.cjs`
- `npm run lint` — `eslint src/ && tsc --noEmit`
- `npm run test:quality` — quality regression suite (CI `validate` job)
- `npm run test:all` — quality + authz + domain + unit suites
- `npm run security:scan` — gitleaks (whole history)
- `npm run smoke` — `tsx scripts/smoke-test-deployment.ts`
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

- **GIS:** interchange boundary is EPSG:4326 `[longitude, latitude]`; reject `[0,0]` (Null Island); `toEPSG3857` throws beyond ±85.0511 lat. Render boundary is EPSG:3857 via MapLibre. Validate topology before parcel geometry updates.
- **Design tokens:** single source `src/index.css`. Use `primary-*` (blue `#0e98d9`), `surface-50–900`, `state-*`, `focus-ring`. Never raw hex, `indigo-*`, `white`/`black`/`slate-*`/`zinc-*` for surfaces/borders. `surface-950` only inside `.public-editorial` (LPD-005); never in authenticated app surfaces.
- **Valuation rates:** never hardcode — delegate to `coctFY2025()` (`src/services/SpatialComputationService.ts`).
- **Auth/tenancy:** claims first, profile second; no self role-escalation; authentication ≠ authorization. Firestore `/users/` roles: `super_admin`, `tenant_admin`, `standard_user`.
- **PII:** run `scrubParcelData` (`src/services/geminiService.ts`) before any parcel payload reaches an LLM. `GEMINI_API_KEY` server-only (never `VITE_`).
- **Storage:** production uploads go to Azure Blob via server-minted SAS (`POST /api/storage/azure/sas`); `VITE_STORAGE_PROVIDER=azure` required for prod builds. Firebase Storage bucket is NOT provisioned.
- **10 core UI states** must be handled (Loading, Success, Empty, Error, Unauthorized, Forbidden, Offline, Slow network, Retry, Partial failure). Never debounce instant-feedback inputs (draw, pan, zoom, sliders); debounce search ≥300ms and viewport persistence ≥2000ms.
- **File headers:** every source file you create/edit must carry the `FILE:` header (first code comment; skeleton in §8 of the full handbook). `.md`/config use slim headers.
- **No governance markers** (`AGENTS.md §N`, `Spec §N`, etc.) in user-reachable output (JSX, API error messages, reports/PDFs/CSV). Enforced by `npm run governance:gate`.

## Nested `AGENTS.md` discovery

Before changing a file, read every `AGENTS.md` from repo root down to that directory (root → target). Registered scoped files: `src/components/`, `src/server/`, `src/backend/`, `src/agent-core/`, `src/mcp/`, `src/db/`, `docs/`, `docs/planning/`, `functions/`. `src/` itself has none (root §7/§8/§9 apply). Chain-walk is an optimisation; the registry in §20.3 is authoritative.

## Git workflow

- Never commit/work on trunk. Resolve trunk dynamically: `git rev-parse --abbrev-ref origin/HEAD` (→ `origin/master`; a `main` branch also exists — do not assume rename completed).
- Fetch upstream first (`git fetch --all --prune`), work on short-lived `feat/*`/`fix/*`/`chore/*` branches, rebase onto trunk, one branch per task, never mix unrelated work.
- `git push --force` forbidden without authorization (use `--force-with-lease` on isolated branches only). Never force-push to trunk.
- Diff hygiene before completing: `git status`, `git diff --stat`, `git diff`. Stage explicit paths, never `git add -A`. Conventional commits `type(scope): subject`.

## Quality gates (run before push/merge; paste output tails)

```bash
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality
npm run security:scan
npm run security:gate
npm run compliance:check
npm run docs:links
npm run governance:gate -- --dir .
```

Shell scripts additionally: `bash -n` + `shellcheck`.

## Completion protocol (after any code change)

1. Dispatch the repo-registered `docs-writer` agent (`.claude/agents/docs-writer.md`, inline fallback) to sync documentation (FILE: headers, `docs/`, §15 freshness if a contract moved).
2. Write one completion note to `.ai-memory/<YYYY-MM-DD>T<HHMMSS>+0200-<tool>-<slug>.md` (tool, branch, task, progress, changed files, verify tail). `.ai-memory/` is gitignored — never commit it, never treat it as repo policy.
3. Only after both may the change be reported complete.

## Work modes (§21)

DISCOVER (read-only, no product code) → PLAN (plan + explicit approval, no code) → IMPLEMENT (one READY task, gates + completion protocol) → RESUME (re-read handoff, preserve uncommitted changes). Max 3 concurrent subagents, depth ≤ 2, ≤ 8 invocations per task; one responsibility + explicit file ownership each. End every task with a report.

## Map refactor note (current work)

Branch `feat/security-token-compliance` is active. Map redesign work spans `src/pages/app/map/*` and `src/components/map/*` (color tokens → state-*/surface-*/primary-*, accessibility, touch targets). Worktrees u1 (tokens), u2 (ui primitives), u3 (map surface) hold isolated subagent work awaiting integration. Do not assume map work is finished; re-verify gates from the last green point before resuming.
