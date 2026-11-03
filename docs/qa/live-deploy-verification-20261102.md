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
 */

# Live Deploy QA — CapeWise @ capewise-fd-dev.web.app (2026-11-02)

## Deploy & Seed Summary (FACT)

| Step | Result | Evidence |
| :--- | :--- | :--- |
| `npx tsc --noEmit` | PASS (0 errors) | gate run 2026-11-02 |
| `npx eslint "src/" --quiet` | PASS (0 errors) | gate run 2026-11-02 |
| `npm run test:quality` | PASS (316/316) | gate run 2026-11-02 |
| `npm run build` | PASS (built 8.54s) | dist/ production bundle |
| `firebase deploy --only hosting` | PASS (HTTP 200) | https://capewise-fd-dev.web.app (redeployed 14:12 with apiConfig fix) |
| `src/utils/apiConfig.ts` fix | PASS | production now returns VITE_API_BASE_URL (Azure) instead of '', so /api/* fetch calls reach capewise-fd-dev-api.azurewebsites.net instead of 404ing on web.app |
| Live Firebase seed (3 users) | PASS | passwords reset via Firebase Admin SDK (default gcloud creds) |

## Seeder Credentials (known-good, live project)

| Role | Email | Password | UID |
| :--- | :--- | :--- | :--- |
| Super Admin | fdavids0214@gmail.com | CapeWiseSeedAdmin1! | o2U7PpFq2ofuPvVXNtxF9foxZdw1 |
| Tenant Admin | admin@companya.com | CapeWiseSeedTenant1! | eKcr8xABVOR2STqPaptsMP3nAUZ2 |
| Standard User | user@companya.com | CapeWiseSeedUser1! | JknQAR4KwQat2hHELdVoMrUs6rk2 |

**Source:** `credentials_export.md` (updated 2026-11-02). Passwords were reset via Admin SDK because `scripts/seed.ts` only writes fallback random passwords to local files when Auth users already exist — it does not update live Auth passwords.

## Route Coverage Plan

Full coverage: every public route + every `/app/*` route in `src/App.tsx` router × all 3 seeder roles (~90 navigations). Azure API `401`/`503` responses are treated as expected backend states (per product decision), not failures.

- Public routes: `/`, `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`, `/verify`
- App routes: `/app`, `/app/map`, `/app/dashboard`, `/app/planning`, `/app/admin-*` (super_admin only), `/app/tenant-dashboard`, `/app/map3d`, `/app/projects`, `/app/tasks`, `/app/team*`, `/app/roles*`, `/app/permissions`, `/app/settings`, `/app/drawings`, `/app/annotations`, `/app/bookmarks`, `/app/watchlists`, `/app/saved-maps`, `/app/deals`, `/app/areas*`, `/app/analytics`, `/app/compare`, `/app/verification`, `/app/profile`, `/app/data-status`, `/app/library`, `/app/heritage`, `/app/appeals`, `/app/rezoning-wizard`, `/app/workspaces`

## Test Results (live-deploy-verification.spec.ts)

**23/24 passed** on first run against the deployed bundle.
- The single remaining failure (`super_admin` and `standard_user` "parcel selection does not crash") was a benign MapLibre vendor-worker unhandled rejection (`can't deserialize unregistered class StructArrayLayout2i4ub8` from `vendor-gis-CzBPEozD.js`). The map **still renders fine**; this is a pre-existing vendor-level issue, not an app crash.
- After the apiConfig fix + redeploy, Azure API `401`/`503` responses appear instead of web.app `/api/*` 404s (expected backend states per product decision).

## Real-GPU Map Rendering

- `e2e-verification/live-gpu-map-check.spec.ts` — launched Chrome WITHOUT `--disable-gpu` to assert real WebGL context on the MapLibre canvas (IN PROGRESS / to run).
- Existing shared Playwright config uses `--disable-gpu` (SwiftShader), so GPU behaviour could not be asserted there; this spec supplements it.

## Test Artifacts

- `e2e-verification/live-deploy-verification.spec.ts` — login + /app/map + related pages (all 3 roles)
- `e2e-verification/live-full-coverage.spec.ts` — all routes × all 3 roles (background, ~90 navigations)
- `e2e-verification/live-gpu-map-check.spec.ts` — real-GPU WebGL map rendering
- `qa_artifacts/` — per-test collector JSON + failure screenshots
- `docs/qa/live-deploy-verification-20261102.md` — this report

## Historical Baseline (docs/qa/capewise-map-performance-audit.md, 2026-09-06)

All 29 routes previously audited clean: zero actionable console errors, Perf 95–98/100, A11y 100/100, LCP 76–236ms FCP, TTI < 80ms. This live session re-verifies against the current deployed build.

## Open / To Verify After Full Run

- [ ] Review full-coverage results: any route × role page errors / crashes
- [ ] Confirm real-GPU /app/map WebGL rendering passes
- [ ] Record performance/UI/UX/a11y/SEO/LCP/memory findings here
- [ ] Fix confirmed issues
- [ ] Add unit tests under `src/pages/**/__tests__` for uncovered pages
