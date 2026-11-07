<!--
FILE: docs/operations/validation.md
PURPOSE: Operations or runbook document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Validation & Constraints — CapeWise Urban Property Intelligence

Last verified: `2026-09-04`. Sources: `package.json`, `firebase.json`, `.firebaserc`,
`firebase-applet-config.json`, `playwright.config.ts`, `.github/workflows/ci.yml`,
`vite.config.ts`, `server.ts` header (build notes).

## Build Commands

```bash
# Full build (Vite SPA + esbuild server.ts bundle) — VERIFIED from package.json
npm run build

# Start (production server, requires build first)
npm run start

# Dev (tsx server.ts on :3000; Vite client proxied)
npm run dev
```

`npm run build` runs (VERIFIED — prior `dist-server`/`--target=node20` claim was STALE):
1. `vite build` — SPA bundle into `dist/`.
2. `esbuild server.ts --bundle --platform=node --format=cjs --external:vite --sourcemap --outfile=dist/server.cjs` — server bundle.

| Check | Command | Source | Verified? | Notes |
|---|---|---|---|---|
| install | `npm ci` (CI) / `npm install` | `ci.yml`, lockfile | YES (config) | `package-lock.json` present; no pnpm/yarn/bun lockfile |
| dev | `npm run dev` (`tsx server.ts`) | `package.json` | YES (config) | Serves on :3000; not executed this run (docs-only task) |
| build | `npm run build` | `package.json` | YES (config) | Not executed this run (docs-only task) |
| lint | `npx eslint "src/" --quiet` | `ci.yml` + `package.json` (`npm run lint` = `eslint src/ && tsc --noEmit`) | YES (config) | AGENTS.md `npx eslint --quiet "src/"` is the same gate, arg order differs only |
| typecheck | `npx tsc --noEmit` | `ci.yml`, `package.json` | YES (config) | `tsconfig.json` includes `src/**`, `server.ts`, `scripts/**` |
| e2e | `npx playwright test` | `playwright.config.ts` | YES (config) | testDir `e2e-verification/` (multiple Playwright spec files), baseURL + webServer `:3000`; NOT `e2e/` |
| unit | `npx tsx --test <file>` | `package.json` (`test:quality`, `test:authz`, `test:domain`, `test:unit`, `test:all` lanes) | PARTIAL | `tsx --test` node:test runner; no Jest/Vitest; `test:quality` runs the largest regression batch; NOT executed this run |
| emulators | `firebase emulators:start` | `firebase.json` | YES (config) | Ports table below; NOT executed this run |

## Lint

```bash
# Zero unused imports (treated as build failure)
npx eslint --quiet "src/"

# Type-check (no emit)
npx tsc --noEmit
```

> **Known issue:** duplicate lint configs (`eslint.config.js` + `eslint.config.ts`) at repo root — reconcile to one before contributors diverge. (Prior `.cjs` claim was STALE; on-disk pair is `.js`/`.ts`.)

## Tests

```bash
# Playwright E2E (3 specs in e2e-verification/)
npx playwright test
```

**Unit tests:** only 1 unit-style file exists (`src/services/planning/capewise-quality.regression.test.ts`; run via `npx tsx`, no Jest/Vitest runner configured; no `tests/` dir). Treat critical services as undertested — `SpatialComputationService`, `safeFirestore`, valuation tier logic, and planning agent are priority candidates for unit-test coverage.

## CI Workflows

| Workflow | Triggers | Steps |
|---|---|---|
| `.github/workflows/ci.yml` | push + PR on `master` / `main` | Install (`npm ci`, Node 22) → ESLint → `tsc --noEmit` → `npm run build` |
| `.github/workflows/codeql.yml` | push + weekly schedule | CodeQL security analysis |

## Known Constraints

- **ESLint**: flat-config style; repo carries BOTH `eslint.config.js` and `eslint.config.ts` (stale `.cjs` claim corrected).
- **TypeScript**: ~5.8, `moduleResolution: bundler`, `jsx: react-jsx`, `@/*` → `src/*`.
- **Node**: CI pins 20; local shell here runs 24; Functions runtime `nodejs24` (`functions/package.json`). Keep CI 20 in mind for syntax support.
- **Vite**: `^8.3.5` (per `package.json:155`; NOT Vite 6 or Vite 7).
- **Firebase emulators**: `singleProjectMode: true`; UI `enabled: true` on :4000 (prior "UI disabled" claim was STALE — `firebase.json` sets `ui.enabled: true`).
- **Firebase Project (local default)**: `capewise-fd-dev` (`.firebaserc` + `firebase-applet-config.json`); Firestore Database ID `(default)`.
- **Legacy AI Studio provisioning (reference only)**: `studio-77615614-4629c` / `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570` / `us-west2`.
- **Missing files (do NOT reference as if present)**: `firestore.indexes.json`, `tailwind.config.*`, `src/config/`, `src/workers/`, `e2e/`, `tests/`.
- **Deprecated dependency**: `@google/generative-ai@^0.24.1` still listed (root + `functions/`); no direct `src/`/`server.ts` import — removal debt. Canonical: `@google/genai` + `firebase/ai`.
- **Removed files (do not restore)**: `src/theme/colors.ts`, `src/theme/capeTownPalette.ts`.

## Emulator Config (VERIFIED from `firebase.json`, 2026-09-04)

```bash
firebase emulators:start
```

| Service   | Port |
|-----------|------|
| Auth      | 9099 |
| Firestore | 18080 |
| Functions | 5001 |
| Hosting   | 5000 |
| Storage   | 9199 |
| UI        | 4000 (enabled) |
| PubSub    | 8085 |
| RTDB      | 9000 |
| Eventarc  | 9299 |
| DataConnect | 9399 |
| Tasks     | 9499 |
| AppHosting | 5002 (`npm run dev`) |

`singleProjectMode: true`.

## Environment Requirements

| Variable | Required By | Notes |
|---|---|---|
| `GEMINI_API_KEY` | `/api/gemini`, `functions/gisAgent` | Server-side only. |
| `VITE_GOOGLE_MAPS_PLATFORM_KEY` | Maps JS + Places client | Exposed to client bundle. |
| `VITE_FIREBASE_API_KEY` | Firebase Web SDK | Exposed to client bundle. |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Web SDK | Exposed to client bundle. |
| `VITE_FIREBASE_PROJECT_ID` | Firebase Web SDK | Local default `capewise-fd-dev` (legacy AI Studio value `studio-77615614-4629c` is reference-only) |
| `VITE_FIREBASE_APP_ID` | Firebase Web SDK | Exposed to client bundle. |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase Web SDK | Exposed to client bundle. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | FCM (if used) | Exposed to client bundle. |
| `VITE_FIREBASE_AI_PROVIDER` / `VITE_FIREBASE_AI_INITIALIZATION_MODE` / `VITE_FIREBASE_AI_DEFAULT_MODEL` | Firebase AI Logic SDK (`firebaseAi.ts`) | `"Gemini Developer API"` / `"prefer_on_device"` / `"gemini-2.5-flash"` (`.env.example`) |
| `SQL_HOST` / `SQL_PORT` / `SQL_USER` / `SQL_PASSWORD` / `SQL_DATABASE` | PostgreSQL via Drizzle (`src/db`) | Server-side only. |
| `VITE_ALGOLIA_APP_ID` / `VITE_ALGOLIA_SEARCH_KEY` | Algolia client search key (search-only) | Exposed to client bundle. |
| `ALGOLIA_ADMIN_KEY` | `/api/search` server-side indexing | Server-side only. |
| `NODE_ENV` | server.ts seed-account guard | Must be `production` in prod. |

## Pre-Commit Checklist

- [ ] `npx eslint --quiet "src/"` clean
- [ ] `npx tsc --noEmit` clean
- [ ] `npm run build` succeeds
- [ ] `npx playwright test` green
- [ ] No new raw Firestore writes (must go through `safeFirestore.ts`)
- [ ] No new theme/color files (`src/index.css` is the single source)
- [ ] All new/edited source files carry the `FILE:` doc header
- [ ] EPSG:4326 at all JSON/Firestore boundaries; reject `[0,0]` and out-of-range coords
- [ ] No role-escalation bypass; `tenantId` scoping preserved
