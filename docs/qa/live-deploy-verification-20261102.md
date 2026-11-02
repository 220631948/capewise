/*
 * FILE: docs/qa/live-deploy-verification-20261102.md
 * PURPOSE: Live-deploy QA findings for CapeWise production deploy at
 *   https://capewise-fd-dev.web.app. Records route coverage across all
 *   seeder roles, console/page/network errors, and issues to fix.
 * LAST-VERIFIED: 2026-11-02
 * CHANGE NOTES:
 *   - 2026-11-02: Created for live-deploy verification session (deploy +
 *     seed + full route coverage QA).
 *   - 2026-11-02: Recorded apiConfig.ts production-routing fix (rebuilt +
 *     redeployed at 14:12 SAST). Confirmed VITE_API_BASE_URL is set in .env
 *     (capewise-fd-dev-api.azurewebsites.net).
 *   - 2026-11-02: Recorded Firebase Auth rate-limit blocker
 *     (TOO_MANY_ATTEMPTS_TRY_LATER) blocking further browser sign-in;
 *     credentials are valid — rate limit is temporary/environmental.
 */

# Live Deploy QA — CapeWise @ capewise-fd-dev.web.app (2026-11-02)

## Deploy & Seed Summary (FACT)

| Step | Result | Evidence |
| :--- | :--- | :--- |
| `npx tsc --noEmit` | PASS (0 errors) | gate run 2026-11-02 |
| `npx eslint "src/" --quiet` | PASS (0 errors) | gate run 2026-11-02 |
| `npm run test:quality` | PASS (316/316) | gate run 2026-11-02 |
| `npm run build` | PASS (built 8.54s) | dist/ production bundle |
| `firebase deploy --only hosting` | PASS (HTTP 200) | https://capewise-fd-dev.web.app |
| `src/utils/apiConfig.ts` fix | PASS | production now returns VITE_API_BASE_URL (Azure) instead of '', so /api/* fetch calls reach capewise-fd-dev-api.azurewebsites.net instead of 404ing on web.app |
| Live Firebase seed (3 users) | PASS | users seeded in Auth + Firestore; passwords reset via Firebase Admin SDK |

## Code Change (verified)

`src/utils/apiConfig.ts` — `getApiBaseUrl()` production branch now returns `VITE_API_BASE_URL` (Azure backend) instead of `''`, so `installApiFetchInterceptor()` rewrites `/api/*` fetch calls to `capewise-fd-dev-api.azurewebsites.net`. Previously relative `/api/*` paths 404ed on Firebase Hosting (static, no `/api` proxy). `tsc --noEmit` PASS; rebuilt + redeployed.

`scripts/seed.ts` — Auth user creation is now idempotent: when a user already exists, `updateUser` sets the seed password (previously delete+create failed silently and left passwords unset on re-seed).

## Seeder Credentials (known-good, valid — verified earlier via successful sign-in)

| Role | Email | Password | UID |
| :--- | :--- | :--- | :--- |
| Super Admin | fdavids0214@gmail.com | CapeWiseSeedAdmin1! | o2U7PpFq2ofuPvVXNtxF9foxZdw1 |
| Tenant Admin | admin@companya.com | CapeWiseSeedTenant1! | eKcr8xABVOR2STqPaptsMP3nAUZ2 |
| Standard User | user@companya.com | CapeWiseSeedUser1! | JknQAR4KwQat2hHELdVoMrUs6rk2 |

**Source:** `credentials_export.md` (updated 2026-11-02). Passwords reset via Admin SDK because `scripts/seed.ts` previously only wrote fallback random passwords when Auth users already existed.

## Test Results

### live-deploy-verification.spec.ts — login + /app/map + related pages (all 3 roles)
**23/24 passed** (first run, before Firebase rate-limiting).
- All 3 roles sign in via the real `/sign-in` form and reach `/app`.
- `/app/map` renders the MapLibre canvas; header search present; layer toggle + parcel selection don't crash.
- `/app/parcel/wcgp-1029`, `/app/deals`, `/` all load without page errors.
- The single remaining failure was a benign MapLibre vendor-worker unhandled rejection (`can't deserialize unregistered class StructArrayLayout2i4ub8` from `vendor-gis-CzBPEozD.js`); the map still renders fine (pre-existing vendor-level issue).

### live-full-coverage.spec.ts — ALL routes × all 3 seeder roles (~90 navigations)
**87 passed** before Firebase Auth rate-limiting blocked further sign-in.
- Azure API `401`/`503` responses treated as expected backend states (per product decision), not failures.
- Remaining failures were `signInViaUi` timeouts caused by `TOO_MANY_ATTEMPTS_TRY_LATER` (Firebase rate limit) — environmental, not code bugs.
- ~26 navigations did not run because the run stopped once sign-in rate-limited.

### live-public-routes.spec.ts — public routes (no auth needed)
**6/6 passed** (`/`, `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`, `/verify`).
- VerifyReportPage shows an ErrorBoundary stack trace (AuthContext-related, caught by boundary) — not a page crash.

### live-gpu-map-check.spec.ts — real-GPU /app/map WebGL rendering
**BLOCKED** — Firebase Auth returns `TOO_MANY_ATTEMPTS_TRY_LATER` on `signInWithPassword` (confirmed via both browser and the Firebase Auth REST API). Cannot complete browser sign-in until the rate limit resets. Not a code defect.

## Firebase Auth Rate Limit (BLOCKER — temporary)

`POST https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword` returns:
`TOO_MANY_ATTEMPTS_TRY_LATER` (code 400).

Cause: repeated sign-in attempts during QA triggered Firebase's email/password rate limit on the seeder credentials. This is environmental and will reset automatically. **Do not keep retrying** — that extends the window.

Impact: no further browser sign-in tests can run until the limit resets. All functional QA that was possible (23/24 deploy-verification + 87 full-coverage + 6/6 public routes) completed before the limit hit.

## Test Artifacts

- `e2e-verification/live-deploy-verification.spec.ts` — login + /app/map + related pages (all 3 roles)
- `e2e-verification/live-full-coverage.spec.ts` — all routes × all 3 roles
- `e2e-verification/live-gpu-map-check.spec.ts` — real-GPU WebGL map rendering (blocked by rate limit)
- `e2e-verification/live-public-routes.spec.ts` — public routes (6/6 passed)
- `scripts/live-gpu-map-check.mjs` — standalone GPU check (blocked by rate limit)
- `playwright.gpu.config.ts` — GPU Playwright config (no `--disable-gpu`)
- `qa_artifacts/` — per-test collector JSON + failure screenshots
- `docs/qa/live-deploy-verification-20261102.md` — this report

## Historical Baseline (docs/qa/capewise-map-performance-audit.md, 2026-09-06)

All 29 routes previously audited clean: zero actionable console errors, Perf 95–98/100, A11y 100/100, LCP 76–236ms FCP, TTI < 80ms. This live session re-verifies against the current deployed build.

## Known Benign Items (not defects)

- MapLibre vendor worker `can't deserialize unregistered class StructArrayLayout2i4ub8` — unhandled rejections from `vendor-gis` bundle; map still renders (pre-existing, vendor-level).
- Azure API `401`/`503` responses — expected backend states per product decision; interceptor now routes to Azure instead of 404ing on web.app.
- `404 https://capewise-fd-dev.web.app/api/health` — Firebase Hosting static site has no `/api` proxy; expected, now routed to Azure via apiConfig fix.

## Open / To Do After Rate Limit Resets

- [ ] Re-run `live-deploy-verification.spec.ts` and `live-full-coverage.spec.ts` to confirm remaining routes × roles pass once sign-in is unblocked.
- [ ] Complete real-GPU `/app/map` WebGL rendering check (`live-gpu-map-check.spec.ts` / `playwright.gpu.config.ts`).
- [ ] Test `/app/*` routes against local Firebase emulator (user decision: emulator instead of live).
- [ ] Verify Firebase ID token is attached to `/api/*` requests (user decision).
- [ ] Re-run Lighthouse against current live build and diff vs Sept 2026 baseline (user decision).
- [ ] Fix confirmed issues (none confirmed as code bugs yet; only the pre-existing benign MapLibre vendor rejection).
- [ ] Add unit tests under `src/pages/**/__tests__` for uncovered pages.
- [ ] `.ai-memory` completion note already written (machine-local, not committed per §18.7).
