<!--
FILE: docs/qa/ROUTE_TEST_MATRIX.md
PURPOSE: Distinguish source route declarations and path templates from concrete browser URL attempts and role-by-route outcomes. Summarize the existing route QA evidence and identify uncovered route behaviors.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Initial route test matrix reconciled against src/App.tsx and recorded live QA results; no test or source files changed.
-->

# Route test matrix — 2026-11-02

## Counting rules

These denominators measure different things and must not be substituted for one another:

| Unit | Current source / recorded count | Meaning |
| --- | ---: | --- |
| `<Route>` elements | 63 | 61 nodes with a `path` or `index` prop (`src/App.tsx:217-310`) plus 2 pathless layout routes (`src/App.tsx:216,236`). |
| Path/index declarations | 61 | Includes the `/app` parent, child routes, aliases, index route, and wildcard; it is not a page count. |
| Explicit path strings | 60 | Path declarations, including the wildcard `*`; one additional route uses `index`. |
| Parameterized route templates | 7 | `/sources/:sourceId`, `/verify/:sealId`, `/app/projects/:projectId`, `/app/team/:uid/edit`, `/app/roles/:roleId/edit`, `/app/parcel/:parcelId`, `/app/areas/:areaId`. Each can represent many concrete URLs. |
| Direct component route entries | 50 | 8 public route entries and 42 `/app` path entries render page components; several entries share a component. |
| Concrete URLs in recorded role sweeps | 51 per super-admin and standard-user run | Test URL attempts, including concrete IDs and route aliases; not 51 source route declarations. |
| Tenant role-gate attempts | 28 total | 9 tenant-admin allowed paths + 5 super-admin-only denials for tenant-admin + 14 role-gated denials for standard user. |

Source denominator: [ROUTE_INVENTORY.md](ROUTE_INVENTORY.md). The route declaration lines are in [src/App.tsx](../../src/App.tsx#L214).

## Recorded execution evidence

Results below are transcribed from [route-navigation-accessibility-20261102.md](route-navigation-accessibility-20261102.md#executed-verification). They were not rerun for this matrix update.

| Test or probe | Attempt denominator and result | What the result establishes | What remains unproven |
| --- | --- | --- | --- |
| `e2e-verification/live-public-routes.spec.ts` on the dev deployment | **6/6** URLs loaded: `/`, `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`, `/verify` | Basic page load with the spec's no-crash/unhandled-rejection checks; title check on landing and visible email field on sign-in. | Only 6 of 10 public route declarations; skips `/signin`, `/signup`, `/sources/:sourceId`, `/verify/:sealId`. No actual nav-click, browser history, mobile, accessibility tree, or page identity check on most routes. |
| `e2e-verification/live-full-pages.spec.ts` on the dev deployment | **34/34 URL attempts** completed | Each attempt met the spec's narrow title/body and critical-error checks. | The list includes noncanonical paths. Catch-all and sign-in redirects can satisfy title/body checks, so this does not mean 34 canonical pages rendered. |
| Settled single-context guest SPA route sweep (`/tmp/capewise-guest-spa-route-sweep-20261102.json`) | **59 SPA route attempts**; 0 load/page errors, 0 unexpected final paths | All protected paths reached the sign-in form; route attempts resolved to expected SPA paths. One expected unknown-seal 404/console error occurred at `/verify/QA-UNKNOWN-SEAL`. | The protected-route result confirms the guest guard/form path only; it does not establish authenticated page content or role authorization. The unknown-seal response is a negative verification case, not a general application load failure. |
| Separate cold-load guest run | **NOT THE ROLE-DENIAL BASELINE** — 2.2 s settle showed transient auth hydration | It exposed an unsettled first-render state. | Superseded for role-denial conclusions by the settled single-context SPA sweep and a focused 10 s `/app/admin-dashboard` probe; do not use its transient redirects to classify final access. |
| `live-deploy-verification.spec.ts`, selected sign-in + `/app/map` checks for three roles | **6/6** | Each supplied role signed in through the UI and rendered the map canvas. | No route-family coverage, denied-route checks, or tenant/API/Firestore authorization proof. |
| Temporary super-admin canonical route sweep | **51 concrete URL attempts** | Recorded all URL navigations completed; no navigation exceptions, page exceptions, or failed HTTP responses; one route recorded a console-error count. | Short settle window and URL/title/first-heading style checks do not establish full content or workflows. Root aliases and `/app` index were listed among compatibility redirects not individually asserted. |
| Temporary standard-user canonical route sweep | **51 concrete URL attempts** | Recorded all URL navigations completed; no navigation exceptions, page exceptions, or failed HTTP responses; two routes recorded console-error counts. | Same limited rendering evidence; access decisions are client UI behavior only, not backend/rules proof. |
| Temporary tenant-admin + standard-user role-gate sweep | **28/28 role/path checks** | Tenant admin reached 9 tenant-admin paths and saw “Access restricted” for 5 super-admin paths; standard user saw that heading on 14 tenant/super-admin paths. | Tests the displayed client denial for those attempted URLs only; does not prove API or database denial. The path case list should be compared to current role-gated routes, including both workspace paths. |
| `npm run test:authz` | **68 tests passed** (recorded) | Existing route parity, role guard, server guard, Firestore static and tenant guard tests passed according to the QA report. | No live deployed route-by-route authorization assertion or data-isolation proof. |

The sweep attempt counts above come from `docs/qa/route-navigation-accessibility-20261102.md:20-28,57,61-76`. They are separate from the 61 path/index declarations and the 63 JSX route nodes.

## Route-family coverage status

| Source route family | Source declaration count | Concrete coverage recorded | Status and gaps |
| --- | ---: | --- | --- |
| Public pages and aliases | 10 | 6 direct URL smoke visits | **PARTIAL** — two aliases and both parameterized routes were not in the six-route smoke. |
| `/app` parent/index | 1 parent + 1 index | Included as a compatibility URL in route reporting, but not individually asserted in the existing verification table | **NOT VERIFIED** — test final URL, role-dependent destination, and history replacement. |
| `/app/map` guest-capable route | 1 | Sign-in + canvas smoke for three roles; other report records a partial guest map journey | **PARTIAL** — no complete guest interaction or route-link history test. |
| `/app` protected general/tenant route leaves | 43 relative path declarations, including one redirect | 51 concrete URL attempts per super-admin and standard-user sweep; role checks target subsets | **PARTIAL** — short navigation checks do not establish content/workflows. Role-denial UI does not prove backend authorization. |
| Root admin alias redirects | 5 | Existing report says compatibility redirects were not individually asserted | **NOT VERIFIED** — verify final target and post-login behavior when unauthenticated. |
| Wildcard catch-all | 1 | A test URL for a nonexistent path is present in `scripts/qa/crawl-runner.mjs:156`; route result is not established in this report | **NOT VERIFIED** — confirm unknown URL behavior and decide whether landing redirect or a not-found page is intended. |

The app-child count of 43 path declarations includes `/app/feature-verification`, a redirect to `/app/verification`. `/app/planning/wizard` is a direct second URL for `RezoningWizard`, not a redirect. Public aliases `/signin` and `/signup` are redirect route declarations. Root aliases also redirect with history replacement. These distinctions are reflected in the inventory and are not additional page components.

## Navigation and authorization probes still needed

- **Direct route vs in-app navigation:** assert canonical final pathname, expected heading/landmark, and active navigation item for each route. Existing URL sweeps are not evidence that visible nav links lead to the expected route.
- **History:** verify back/forward after normal links and redirects. Source uses `replace` for aliases, app index, feature-verification, root aliases, and wildcard (`src/App.tsx:219,221,289,303-310`), but recorded evidence does not cover history stack behavior.
- **Deep links:** test direct loading for all seven parameterized path templates, unknown IDs, query/hash fragments, and reload through the configured SPA fallback. Firebase Hosting rewrite intent is in `firebase.json:24-32`; deployment rewrite behavior remains environment-specific.
- **Role matrix:** repeat the 14 explicit `RequireRole` routes using all relevant identities, including both `/app/workspaces` and `/app/admin-workspaces`, then pair UI results with server/API and Firestore-rule denial checks.
- **Guest-visible links:** `CollapsibleSidebar` marks `/app/map3d` and `/app/analytics` public, while their route elements require authentication (`src/components/layout/CollapsibleSidebar.tsx:175-189`; `src/App.tsx:249-259,281`). Confirm the mobile drawer behavior for a guest and align the nav marker or route requirement.
- **Responsive coverage:** rerun representative menu journeys at narrow mobile and desktop widths; the existing route-role sweep was desktop-only per the source QA report. A responsive screenshot or Lighthouse run does not establish mobile route navigation coverage.
- **Unknown routes and hidden routes:** test the wildcard, the hidden-but-route-accessible diagnostics pages, and stale bookmarks; do not treat sidebar omission as an authorization boundary.
- **Feature flags:** no route-level feature flag declaration was found in `src/App.tsx`. Unknown means no route gate is evidenced by the inspected source; it does not establish whether a separate remote flag system exists elsewhere.

## Evidence boundary

Route wiring describes client-side reachability and redirect behavior. Browser headings can show a client guard's denial state but cannot establish that a protected request is denied by Express, Firestore rules, or the database. Route smoke tests also do not prove accessibility, SEO indexing behavior, LCP, or map memory lifecycle; those checks require their own evidence and denominators.
