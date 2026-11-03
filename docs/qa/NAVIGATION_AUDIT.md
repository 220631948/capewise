<!--
FILE: docs/qa/NAVIGATION_AUDIT.md
PURPOSE: Reconcile the current React Router declaration set with navigation components and recorded QA evidence. Separate source-derived route facts from runtime coverage and identify navigation, redirect, and authorization verification gaps.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES: Initial additive route and navigation audit; no source or other QA documents changed.
  2026-11-03: QA-F-002 resolved by ADR-QA-015 (map3d guest-capable, analytics locked); QA-F-006 resolved to a client-side 404; added QA-F-008 (locked items still navigate) and the post-fix 7/7 local probe.
-->

# Route discovery and navigation audit — 2026-11-02 (updated 2026-11-03)

## Scope and evidence status

This audit reads the current `src/App.tsx` route tree, `PublicLayout`, `AppLayout`, `CollapsibleSidebar`, route guards, Firebase Hosting rewrites, and the existing route inventory and QA reports. It does not use credentials or modify source/test files. The concurrent `src/pages/app/FeatureVerificationPage.tsx` edit was left untouched.

Evidence labels:

- **SOURCE FACT** — current working-tree code or configuration, cited by file and line.
- **RECORDED RUN** — a result already recorded in `docs/qa/route-navigation-accessibility-20261102.md`; this audit did not rerun it.
- **NOT VERIFIED** — no current evidence demonstrates the runtime behavior.
- **STATIC RISK** — code suggests a mismatch or failure mode that needs browser confirmation.

## Route denominator

`src/App.tsx:214-310` contains **61 path/index route declarations**, plus **2 pathless layout routes** at lines 216 and 236, for **63 `<Route>` elements total**. The path/index denominator counts route declarations, not screens, concrete parameter values, or role attempts.

| Declaration group | Count | Notes |
| --- | ---: | --- |
| Public child declarations | 10 | 8 page-route declarations plus `/signin` and `/signup` redirects. Includes parameter templates `/sources/:sourceId` and `/verify/:sealId`. |
| `/app` parent | 1 | Layout boundary, not a page leaf. |
| `/app` child declarations | 44 | One index redirect plus 43 relative path declarations; includes the `/app/feature-verification` redirect. |
| Root admin aliases | 5 | Redirect to matching `/app/admin-*` paths. |
| Catch-all | 1 | Redirects unknown paths to `/`. |
| **Path/index declarations** | **61** | Sum of the rows above. |
| Pathless layout wrappers | 2 | `PublicLayout` and `TenantAuthGuard` route nodes. |
| **All `<Route>` elements** | **63** | Includes pathless layout wrappers. |

The 61 path/index declarations therefore are not “61 pages.” There are 50 direct component-page route entries (8 public and 42 app path routes); those entries include shared components mounted at multiple paths. The other 10 declarations are redirect entries, and `/app` is the parent layout declaration. Route-template counts, page-component counts, concrete URL attempts, and role-by-route attempts must not share a denominator.

**RECORDED RUN:** the existing audit reports 51 concrete route/test-parameter URL attempts per super-admin and standard-user pass, 14 role-gated URL attempts per tenant-admin/standard-user role-gate pass, and separate 6-route public smoke coverage. These are attempt counts for those specific harnesses, not proof that all 61 path/index declarations or every role combination were tested. See `docs/qa/route-navigation-accessibility-20261102.md:20-28,61-76`.

## Reconciliation with `ROUTE_INVENTORY.md`

The route inventory is a useful path list, but several statements need correction or tighter labels before it should be treated as a current access/coverage matrix.

1. **Counts mix declarations and route pages.** The table lists app paths A1–A43 and separately lists `/app/feature-verification` as D1; the router has 44 app child declarations including the index route and that redirect (`src/App.tsx:232-298`). D1 is a route declaration even though it is not a page. D2 (`/app/planning/wizard`) is a direct alias rendering `RezoningWizard`, not a redirect (`src/App.tsx:295-296`). The “Internal Redirects” heading should not count D2 as a redirect.
2. **“All `/app/*` except map redirect to sign-in” is too broad.** `TenantAuthGuard` wraps all app children except the sibling `/app/map` route, and its nested paths are then subject to explicit `RequireAuth` and optional role guards (`src/App.tsx:231-299`). `RequireAuth` redirects a guest to sign-in while preserving `location` in router state (`src/components/RequireAuth.tsx:63-91`). Authenticated users with no tenant resolve may instead be redirected to `/register-tenant` by `TenantAuthGuard` (`src/components/TenantAuthGuard.tsx:114-124`). The map3d route has its own `RequireAuth` (`src/App.tsx:249-259`).
3. **The standard-user blocked list omits a role-gated path.** Both `/app/workspaces` and `/app/admin-workspaces` require `tenant_admin` or `super_admin` in the source (`src/App.tsx:297-298`); the current inventory matrix identifies only A42 as blocked and omits A43 from that blocked list (`docs/qa/ROUTE_INVENTORY.md:108-113`).
4. **The inventory assigns unsupported roles to `LibraryPage`.** `/app/library` has `RequireAuth` but no `RequireRole`; tenant membership still applies through the parent guard (`src/App.tsx:236-237,292`). The inventory calls it tenant-admin/super-admin only (`docs/qa/ROUTE_INVENTORY.md:68`).
5. **“All pages lazy loaded” is broadly correct at page level, but the boundaries are nested.** `LandingPage` and `PublicLayout` are eager; all other page components and `AppLayout` use `React.lazy` (`src/App.tsx:86-140`). There is an app-wide `Suspense` fallback (`src/App.tsx:213-214`), a separate `AppLayout` outlet fallback (`src/layouts/AppLayout.tsx:369-381`), and a route-specific fallback for map3d (`src/App.tsx:249-259`). None of those source facts proves chunk-load failure recovery; no route error boundary is visible in the route tree.
6. **No router feature-flag gate was found.** Navigation groups vary by profile role and `browseMode` (`src/components/layout/CollapsibleSidebar.tsx:127-210`), which is role/mode conditional navigation rather than a route feature flag.

## Navigation, history, and direct-route behavior

### Public layout

- **SOURCE FACT:** Desktop primary navigation is hidden below `md` and contains Live Map and Catalog (`src/layouts/PublicLayout.tsx:92-96`). A separate mobile navigation contains Live Map, Catalog, and Sign In for signed-out users (`src/layouts/PublicLayout.tsx:130-156`). The header retains Get Started in its shared header action area (`src/layouts/PublicLayout.tsx:117-125`).
- **SOURCE FACT:** Public layout includes a skip link and `main#main-content`, and calls `useRouteFocusReset` (`src/layouts/PublicLayout.tsx:69-79,158-160`).
- **NOT VERIFIED:** No recorded keyboard-only test proves the visible desktop/mobile navigation, focus reset, skip link, or browser back/forward behavior across these public routes.

### Authenticated layout and sidebar

- **SOURCE FACT:** The app layout renders a desktop sidebar on non-map routes and uses a mobile drawer on small viewports (`src/layouts/AppLayout.tsx:173-180` and `src/layouts/AppLayout.tsx:181-240`; mobile drawer content is rendered through `CollapsibleSidebar`). Route focus reset is installed at layout mount (`src/layouts/AppLayout.tsx:109-115`).
- **SOURCE FACT:** `CollapsibleSidebar` computes the active item with exact pathname equality (`src/components/layout/CollapsibleSidebar.tsx:351-353`). Parameterized child routes such as `/app/projects/:projectId`, `/app/team/:uid/edit`, `/app/roles/:roleId/edit`, and `/app/areas/:areaId` therefore do not match their list parent path by equality. **STATIC RISK:** parent section highlighting may disappear on detail/edit pages; confirm in browser and consider prefix/route matching if that is unintended.
- **RESOLVED (2026-11-03, QA-F-002 / ADR-QA-015) — nav/guard mismatch.** The general navigation previously marked `/app/map3d` and `/app/analytics` as `public: true` while both route declarations required authentication, so guests saw unlocked links that dead-ended at `/sign-in`. The boundary is now split: `/app/map3d` is genuinely guest-capable (route outside `TenantAuthGuard`, `public: true`), and `/app/analytics` is locked (`public: false`, route back inside `RequireAuth` inside `TenantAuthGuard`) because its only data path, `POST /api/analytics/bigquery`, is gated by `adminRequireRole(['super_admin','tenant_admin'])` at `server.ts:6080`. Verified locally: guest drawer shows 3D Explorer as a live link that opens `/app/map3d`, and Market Analytics as `Sign in required`.
- **CONFIRMED (2026-11-03, QA-F-008) — "locked" items are still links.** Locked items render `to={isLocked ? '#' : item.to}` (`src/components/layout/CollapsibleSidebar.tsx:356`). React Router resolves the relative `"#"` against the current location, so on `/app/map` a locked item's `href` is `/app/map`, not `#`. The lock is conveyed only by reduced opacity, a lock icon and `title="Sign in required"`; the element remains a focusable, activatable link. Fix: render a non-interactive element for locked items.
- **SOURCE FACT:** Diagnostics Lab and Source Health are hidden behind the sidebar's admin-only group in ordinary mode (`src/components/layout/CollapsibleSidebar.tsx:199-209,310-312`), while their routes use `RequireAuth` under the tenant guard without a `RequireRole` (`src/App.tsx:283-285`). This means route authorization and sidebar discoverability intentionally differ: an authenticated standard user can reach those routes by direct URL even though they are hidden from the standard navigation.
- **SOURCE FACT:** A breadcrumb component exists, but the only `Breadcrumb` use found under `src/pages` and `src/layouts` is a page-local breadcrumb in `ValuationAppealsPage.tsx:288`. **NOT VERIFIED:** Deep-link orientation and parent return paths on project, area, parcel, team-edit, and role-edit pages have not been consistently checked as a route-navigation journey.

### Redirects, browser history, and unknown paths

- **SOURCE FACT:** `/signin` and `/signup` redirect with `replace`; `/app/feature-verification` uses a relative `Navigate` with `replace`; root admin aliases use `replace`; the catch-all redirects to `/` with `replace` (`src/App.tsx:219,221,289,303-310`). The `/app` index also replaces history with a role/browse-mode destination (`src/App.tsx:162-170`).
- **SOURCE FACT:** Firebase Hosting rewrites all non-API paths to `/index.html`, enabling the SPA to receive direct deep links (`firebase.json:24-32`). This configuration is not a live-origin proof that every production/CDN path currently serves the deployed rewrite.
- **FIXED LOCALLY (2026-11-03, QA-F-006 / ADR-QA-013):** unknown paths previously fell through the catch-all to the landing page (`src/App.tsx:310`), so a typo or stale bookmark looked like a successful navigation. The wildcard now renders `NotFoundPage` inside `PublicLayout`, preserving the requested path in the address bar. Verified locally: `/definitely-not-a-route-qa-2026` keeps its path and shows the not-found heading. The deployed bundle still redirects to `/` until redeploy, and Firebase Hosting's SPA rewrite still returns HTTP 200 — a hosting-level 404 is a separate follow-up.
- **VERIFIED (2026-11-03):** browser history behaves correctly. Back after the `/signin` alias does **not** restore the replaced alias (final path `blank`), and back after a protected-route redirect returns to the previous page (`/app/map`), so there is no back-button trap.
- **NOT VERIFIED:** Deep links with query/hash state through authentication are not comprehensively tested. Sign-in restores pathname, search, and hash from `location.state.from` (`src/pages/SignInPage.tsx:132-143`); signup restores only a pathname (`src/pages/SignUpPage.tsx:92-97`). Test both if sign-up can be entered as the recovery destination from a protected route.

## Existing route QA and what it proves

| Evidence | Recorded result | Limit |
| --- | --- | --- |
| `live-public-routes.spec.ts` | 6 public URLs loaded | Omits `/sources/:sourceId`, `/verify/:sealId`, redirects, nav journeys, history, and mobile coverage. The existing report documents this as a load smoke, not interaction coverage (`docs/qa/route-navigation-accessibility-20261102.md:20`). |
| `live-full-pages.spec.ts` | 34 URL attempts | Includes stale/noncanonical paths; title/body presence does not prove canonical route identity or expected authorization (`docs/qa/route-navigation-accessibility-20261102.md:21,76`). |
| Temporary route/role sweeps | 51 concrete URL attempts each for super-admin and standard-user; 14 role-gated attempts for tenant-admin and standard-user | Navigation/guard state evidence only; no mutation or deployed API/Firestore authorization proof (`docs/qa/route-navigation-accessibility-20261102.md:23-24,57,61-76`). |
| `scripts/qa/crawl-runner.mjs` | Static inventory has public, workspace, tenant, super-admin, alias, and catch-all cases | Defines test URLs, not executed behavior; includes 51 concrete test IDs across those sections (`scripts/qa/crawl-runner.mjs:87-156`). |
| `npm run test:authz` | 68 tests recorded passing | Supports client/server/rules static/contract checks listed in the source audit, but does not exercise every browser route or prove deployed access behavior (`docs/qa/route-navigation-accessibility-20261102.md:26`). |
| `route-integrity-probe.spec.ts` — pre-fix, dev deployment (2026-11-03) | **7/7 passed**, 20 recorded probes | Proves final pathname, first heading, and redirect/history behaviour on the deployed bundle *before* the fixes. Superseded. |
| `route-integrity-probe.spec.ts` — post-fix, local `:3100` (2026-11-03) | **7/7 passed** | Asserts the fixed contract: 404 keeps its path, guest 3D Explorer opens `/app/map3d`, guest Market Analytics is `Sign in required`, unknown parcel never claims a live record. Does not prove backend authorization, active nav item, or content beyond the first heading. |

**Direct route authorization evidence:** source wiring is explicit (`src/App.tsx:231-299`), and the existing report records browser UI denial headings for the tested tenant/admin matrices. Neither source nor UI heading evidence alone establishes that protected backend/API/database operations reject unauthorized requests. The report makes this distinction at `docs/qa/route-navigation-accessibility-20261102.md:24,61,74`.

## Follow-up validation needed

1. Build a route-declaration-derived test matrix and assert final URL plus an expected page-specific heading/landmark. Track route-pattern, concrete URL, and role-attempt totals separately.
2. Test canonical and alias routes by direct load, then navigate through visible menus/links. Include browser back/forward, query/hash preservation, invalid IDs, and unknown paths.
3. Test access in guest, standard-user, tenant-admin, and super-admin contexts for all guarded route families. Pair browser results with API/Firestore authorization tests; do not infer backend security from navigation or a rendered denial heading.
4. At mobile and desktop widths, verify the public nav, app sidebar/drawer, menu open/close and focus behavior, active-parent state on detail routes, and navigation from the map shell where the sidebar is hidden.
5. Verify lazy route loading states and failed chunk recovery, plus focus behavior after both link navigation and redirects. The current source shows Suspense loading states but no route error boundary in the router tree.
6. Resolve the remaining navigation defects: locked items still navigate (**QA-F-008**), the hidden-but-directly-accessible diagnostics routes, and the exact-match active state on nested routes. QA-F-002 and QA-F-006 are resolved in the working tree.

## Workspace and verification note

The 2026-11-03 pass added `e2e-verification/route-integrity-probe.spec.ts`. It was first run against `https://capewise-fd-dev.web.app` (7/7, pre-fix assertions), then re-run against a local server on `:3100` with `VITE_USE_FIREBASE_EMULATOR=false` after the fixes (7/7, post-fix assertions) because the deployed bundle predates them. Gate output for the same working tree: `tsc --noEmit` 0, `eslint "src/" --quiet` 0, `test:quality` 316/316, `test:authz` 68/68. Per-probe evidence is in `/tmp/opencode/route-integrity-probe.json`. The earlier source-only sections above were not re-derived and remain labelled as source facts.

