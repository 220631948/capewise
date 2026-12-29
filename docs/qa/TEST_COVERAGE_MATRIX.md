<!--
FILE: docs/qa/TEST_COVERAGE_MATRIX.md
PURPOSE: Source-backed inventory of registered automated tests and the behavior they cover.
LAST-VERIFIED: 2026-12-29
CHANGE NOTES:
  - 2026-11-02: Created from the working tree, package scripts, route declarations, and CI workflows; execution status is reported separately from registration.
  - 2026-12-29: Updated `npm run test:rules` CI reach to reflect the blocking `firestore-rules` job in `.github/workflows/ci.yml` (path-scoped on PRs, unconditional on trunk/merge_group/workflow_dispatch).
-->

# Automated Test Coverage Matrix

**Review date:** 2026-11-02  
**Method:** read-only inspection of package scripts, workflow YAML, route declarations, and test files. No tests were run for this inventory.  
**Status meaning:** `REGISTERED` means a command/spec is present; `PASS` requires an execution result from this review. All unrun checks below are `NOT RUN`.

## Inventory and denominators

| Evidence set | Working-tree count | What the count means | What it does not mean |
|---|---:|---|---|
| `src/pages/**/*.tsx` | 51 files | Page component files discovered by `rg --files src/pages \| rg '\\.tsx$'` | Route coverage or component coverage percentage |
| Page-scoped test files | 4 files | `VerifyReportPage`, `ParcelDetailPage`, `ValuationAppealsPage`, and `MapPageEagerImports` test files | Full page rendering or navigation coverage |
| Test/spec files under `src/`, `scripts/`, `e2e-verification/` | 100 files | Working-tree filename inventory (`*.test.*` / `*.spec.*`; includes untracked files) | Number of executed cases, passing tests, or maintained suites |
| Playwright specs under `e2e-verification/` | 24 files | Browser spec inventory in this working tree | A CI-run browser suite; neither workflow invokes Playwright |
| Route declarations | 60 literal `path` declarations in `src/App.tsx` | Includes nested paths, root aliases, public aliases, parameterized routes, and catch-all | 60 independently rendered pages; several declarations redirect or share a component |

The source router is the denominator for route behavior: public routes are declared at [src/App.tsx:214-228](../../src/App.tsx), `/app` routes at [src/App.tsx:230-300](../../src/App.tsx), and root admin aliases plus catch-all at [src/App.tsx:302-310](../../src/App.tsx). The older [ROUTE_INVENTORY.md](ROUTE_INVENTORY.md) and [QA_RUN_STATUS.md](QA_RUN_STATUS.md) are useful planning records, not test execution evidence; reconcile their route totals with current source before using percentages.

## Registered commands and CI reach

| Command / workflow | Registered behavior | CI use | Current review result |
|---|---|---|---|
| `npm run test:quality` | Curated Node test runner list: planning/dossier, report seal, payment, selected page and spatial regressions | `ci.yml` validate job; also production deployment preflight is narrower and differs | `NOT RUN` |
| `npm run test:authz` | Guards, route parity, search authorization, Firestore rules static checks, role/tenant UI guard | Not in `.github/workflows/ci.yml` | `NOT RUN` |
| `npm run test:domain` | Billing, subscription, ledger, report seal, valuation, planning and domain tests | Not in CI workflow | `NOT RUN` |
| `npm run test:unit` | Formatter, parcel page, project evidence/municipality/bookmark hooks, robust fetch | Not in CI workflow | `NOT RUN` |
| `npm run test:all` | Sequential quality + authz + domain + unit commands | Not called by CI | `NOT RUN` |
| `npm run test:rules` | Starts a Firestore emulator, seeds temporary test documents, checks rules, then tears the emulator down | Blocking `ci.yml` `firestore-rules` job (path-scoped on `pull_request` for `firestore.rules`, `scripts/qa/rules-emulator-harness.*`, `firebase.json`, `.firebaserc`, `package-lock.json`, `.github/workflows/ci.yml`; unconditional on `push` to `master`, `merge_group`, and `workflow_dispatch`) | `NOT RUN` |
| Playwright (`npx playwright test`) | Spec files under `e2e-verification/`; configs serialize execution with one worker and zero retries | No Playwright step in CI | `NOT RUN` |
| `npm run ui:live`, `npm run ui:visual` | Real Chromium checks against a running local server; environment-dependent | Not in CI workflow | `NOT RUN` |
| Lighthouse scripts | Single-route and multi-route performance/accessibility/SEO audits; write reports/artifacts | Not in CI workflow | `NOT RUN` |

Source evidence: [package.json:14-45](../../package.json), [CI workflow](../../.github/workflows/ci.yml), and [production validation steps](../../.github/workflows/deploy-production.yml). CI runs ESLint, TypeScript, build, `test:discover`, docs links, governance-leak check, security scan, `a11y-audit`, `functions-build`, and the blocking `firestore-rules` emulator harness (`npm run test:rules`, path-scoped on PRs and unconditional on trunk); it does not run the Playwright `e2e-verification/` route specs, Lighthouse, or memory profiling. Production deployment validation runs four neighborhood scripts, rather than the same suite as `test:quality`.

There is no `npm test` script and no tracked Vitest/Jest/nyc/c8 coverage configuration found in the inspected tree. The repository uses `tsx --test`/Node's test APIs and standalone QA scripts. Thus no measured line/branch/page coverage percentage is available from this inventory.

## Behavior coverage and gaps

| Area | Evidence present | Coverage gap / limit | Status |
|---|---|---|---|
| Page components | Four page-focused test files; `MapPageEagerImports` checks spatial annotation geometry and deferred imports; `VerifyReportPage` tests component construction; parcel and appeals have unit files | 51 page files total; only four page-scoped test files. Most routing, loading/empty/error states, form flows, and user-visible content are not covered by these unit tests | `PARTIAL` |
| Route navigation | Browser specs include live public route checks and a live full-pages URL list (34 paths); `src/App.tsx` declares public, guarded, role-restricted, alias and parameter routes | The 34-path smoke is not a complete enumeration of the 60 declarations; direct loads alone do not prove nav links, redirects, route parameters, or protected-page behavior. Browser specs are outside CI | `PARTIAL / NOT RUN` |
| Authentication and roles | `test:authz` includes `auth-guard`, `route-auth-parity`, Firestore static rules, claims mutation, entitlement and `TenantAuthGuard` suites; browser helper signs in through UI using `DEV_TEST_*` variables | Helper requires email/password/UID variables at import and expects emulator Auth `:9099` + Firestore `:18080`. Live Auth may be rate-limited; role matrix needs isolated test identities and tenant fixtures. Static contract tests do not prove deployed claims or tenant isolation | `PARTIAL / NOT RUN` |
| Spatial correctness | Spatial/domain tests include EPSG:4326, Null Island, bounding-box/search, geometry validity/anchors, and map eager-import contracts | Deterministic fixture checks do not prove real municipal source correctness, PostGIS plans/index use, actual MapLibre GPU behavior, cross-tenant parcel isolation, or live tile availability | `PARTIAL` |
| Accessibility | Axe checks occur in `landing-3d`, `frontend-primitives`, and `app-map-probe`; static token QA is separately registered | Axe coverage is selective, not all routes/roles/states/viewports. No axe job is in CI. Automated axe does not replace keyboard, screen reader, zoom, reduced-motion, or manual contrast review | `PARTIAL / NOT RUN` |
| Performance and LCP | `app-map-probe` collects browser performance signals; Lighthouse scripts can record LCP/CLS/SEO and multi-route scores | These are opt-in scripts outside CI; no enforced per-route LCP/INP/CLS budgets or stable environment baseline is defined here. Chromium configs and map runtime/provider variability affect results | `PARTIAL / NOT RUN` |
| Memory leaks | Chrome DevTools tooling is available outside the checked-in test suites | No repeatable route-mount/unmount heap-retention threshold test was found in the inspected test/spec/script matches; no leak gate exists in CI | `GAP / NOT RUN` |
| SEO | Lighthouse scripts request SEO category; route tests generally check title/body presence | No CI assertion matrix for canonical URLs, robots directives, structured data, per-route metadata, or indexability; gated app routes are not SEO landing pages | `PARTIAL / NOT RUN` |
| Fixtures and mocks | Synthetic spatial/property fixtures, Firestore-shaped in-memory stubs, and browser fixture pages exist | Mocked happy paths cannot establish fidelity to Firebase/Express/third-party provider behavior; live tests are sensitive to remote availability and intentionally ignore some provider errors | `PARTIAL` |

Examples of source-backed coverage include [route authorization parity](../../scripts/route-auth-parity.test.ts), [Auth guard tests](../../scripts/auth-guard.test.ts), [page test files](../../src/pages/__tests__/VerifyReportPage.unit.test.ts), [map eager-import / geometry tests](../../src/pages/app/__tests__/MapPageEagerImports.test.tsx), and [Firestore rules harness](../../scripts/qa/rules-emulator-harness.mjs). Current Playwright route sweep specs include untracked files, so their presence is provisional working-tree evidence rather than a stable repository contract.

## Reproducibility and flake risks

- `playwright.config.ts` defaults to port `3000`, reuses an existing server, has `workers: 1`, and `retries: 0`; a service already bound there may be mistaken for the intended app. `PLAYWRIGHT_BASE_URL` disables its `webServer` block, so the caller must own and prepare that target.
- The standard Chromium launch includes `--disable-gpu`; it cannot substantiate WebGL rendering. `playwright.appmap.config.ts` enables SwiftShader for map checks, but has no `webServer` and requires the caller to serve the expected build on its base URL (default `:3009`).
- Auth helpers require explicit seeded credentials and UID variables. Module-level account loading means missing variables can fail before tests are selected. Emulator state, Auth throttling, external maps/search APIs, Azure API health, browser installation, and shared local ports can make outcomes environment-sensitive.
- The emulator rules harness writes fixtures to a fresh, temporary Firestore emulator. It is isolated from production by design, but it mutates that emulator during execution; do not point its seed flow at a live project.
- Some live route specs suppress selected Firebase/provider/tile errors. Preserve raw network and console evidence alongside assertions; an ignored failure must not be represented as a clean provider path.
- Browser suites write test output, traces/reports, screenshots, or JSON under configured artifact directories. They are not read-only at the filesystem level even when app navigation is read-only.

Evidence: [Playwright config](../../playwright.config.ts), [WebGL map config](../../playwright.appmap.config.ts), [auth helper](../../e2e-verification/helpers/auth.ts), [rules harness](../../scripts/qa/rules-emulator-harness.mjs), and the current working-tree specs `e2e-verification/live-public-routes.spec.ts` and `e2e-verification/live-full-pages.spec.ts`.

## Follow-up checks

| Check | Status | Evidence needed to close |
|---|---|---|
| Run `npm run test:quality`, `npm run test:authz`, `npm run test:domain`, `npm run test:unit` | `NOT RUN` | Command output and Node version, separately for each lane |
| Run Firestore rules emulator harness | `NOT RUN` | Emulator-scoped run result and cleanup confirmation |
| Run local role-based navigation matrix with super admin, tenant admin, standard user, and guest | `BLOCKED` pending a prepared emulator/app fixture | Authenticated browser evidence for expected allow/deny behavior and tenant isolation; no live account needed |
| Run public + protected route suite | `NOT RUN` | Explicit route denominator from current `src/App.tsx`, test results, console/network evidence; role-gated routes must be exercised under each applicable persona |
| Run accessibility checks across all route families and mobile/desktop | `NOT RUN` | Axe results per route/state plus keyboard/manual follow-up for flagged or unautomatable cases |
| Collect reproducible LCP/CLS/INP and map performance results | `NOT RUN` | Local/deployed target, device/CPU/network profile, repeated runs and trace artifacts; define budgets before making these gates |
| Establish memory-retention regression check | `NOT RUN` | Repeatable mount/unmount workload, heap snapshots before/after, retained-object attribution and threshold |

No finding in this matrix represents a test pass or an application defect by itself. The matrix records what is registered, what is absent, and what remains unverified.
