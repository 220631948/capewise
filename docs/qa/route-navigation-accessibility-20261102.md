<!--
FILE: docs/qa/route-navigation-accessibility-20261102.md
PURPOSE: Record an evidence-led route, role, accessibility, UX, SEO, and performance audit of CapeWise pages.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Initial audit; combines live headless browser runs, existing unit/authorization tests, static source review, and outstanding checks.
-->

# CapeWise route, page, and UX audit — 2026-11-02

## Scope and confidence

This audit covers public routes, app routes mapped in `src/App.tsx`, role guards, the requested pages under `src/pages/` and `src/pages/app/`, and the existing browser/unit/auth test coverage. Existing dirty and untracked files were preserved. No production code was changed and no QA records were created.

Evidence labels: **VERIFIED** means an executed test or current source; **PARTIAL** means only a route shell/guard or limited assertion was exercised; **NOT RUN** means no evidence was collected. Static findings identify implementation risks; they are not claims that a user-facing failure was reproduced unless stated.

## Executed verification

| Check | Result | What it establishes | What it does not establish |
| --- | --- | --- | --- |
| `live-public-routes.spec.ts` on `https://capewise-fd-dev.web.app` | **PASS — 6/6** | `/`, `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`, `/verify` loaded; suite recorded zero page errors, unhandled rejections, and non-ignored failed responses. | Interactions, source detail, seal IDs, keyboard/screen reader behavior, SEO quality, LCP, mobile layout, or memory stability. |
| `live-full-pages.spec.ts` on the dev site | **PASS — 34/34 URL visits** | Each supplied URL returned a page with a non-empty title/body and no failure matching that test's narrow critical-error filter. | Correct route matching or page rendering. It visits stale/nonexistent paths and private routes can pass after redirecting to sign-in. It must not be reported as 34 pages functionally verified. |
| `live-deploy-verification.spec.ts`, selected `01 sign in` and `02 /app/map` for all 3 supplied roles | **PASS — 6/6** | Each role signed in through the UI and rendered the map canvas on the live dev deployment. | Other route authorization decisions, tenant isolation, data mutations, or account-specific CRUD. |
| `npm run test:unit` | **PASS — 7 tests** | Existing utility, hook, fetch, and ParcelDetailPage unit assertions passed. | Coverage of most requested pages; only ParcelDetailPage among the listed app pages is represented. |
| `npm run test:authz` | **PASS — 68 tests** | Existing route parity, role guard, server guard, Firestore static, and tenant guard tests passed. | Live browser role-denial behavior for every route or deployed rules/data parity. |
| `npm run test:quality` | **PASS — 316 tests** | Existing PBI and quality-regression suites passed. | Does not replace page-level browser and a11y checks. |
| `npm run docs:links` | **PASS — 0 gating failures** | 2,476 relative links checked across 1,028 markdown files; 7 vendored upstream links are reported as non-gating. | Does not prove semantic correctness of every link target. |
| `npm run governance:gate -- --dir .` | **PASS** | 722 candidate paths; no internal governance marker in user-reachable text. | Does not review product claims for factual accuracy. |
| Chrome DevTools interactive session | **NOT RUN** | Tool reported no X server. | Screenshots, browser accessibility tree, DevTools trace, and heap snapshot. Lighthouse was run separately from the local CLI. |
| Lighthouse mobile landing audit, Lighthouse 13.5.0 | **PARTIAL — one simulated run** | Landing `/` scored Performance **49**, Accessibility **98**, SEO **92**. FCP **1.3 s**, LCP **5.5 s**, TBT **930 ms**, Speed Index **10.3 s**, CLS **0**. Lighthouse identified the hero paragraph as the LCP node and reported about **6.45 s element render delay** in its LCP breakdown. | One lab run on the dev deployment is not field Web Vitals or a stable baseline; it does not cover other public routes or authenticated pages. |

The Lighthouse JSON was written outside the repo to `/tmp/capewise-lighthouse-mobile-20261102.json`. It reports a heading-order failure on a landing-page `h4` heading. Its `robots-txt` audit explanation is **“Fetch of robots.txt failed: Timed out fetching resource”**, not a syntax error. A separate read-only HTTP request returned status 200 with `text/plain` and a robots policy disallowing `/app/` and `/api/`; investigate the Lighthouse fetch timeout, but do not label the deployed file malformed based on this run.

Commands used for the passing scripted checks:

```text
PLAYWRIGHT_BASE_URL=https://capewise-fd-dev.web.app npx playwright test e2e-verification/live-public-routes.spec.ts --config=playwright.config.ts --project=chromium-desktop --reporter=list
npx playwright test e2e-verification/live-full-pages.spec.ts --config=playwright.config.ts --project=chromium-desktop --reporter=list
DEV_TEST_* role environment values (kept out of this report) PLAYWRIGHT_BASE_URL=https://capewise-fd-dev.web.app npx playwright test e2e-verification/live-deploy-verification.spec.ts --config=playwright.config.ts --project=chromium-desktop --grep '01 sign in|02 /app/map' --reporter=list
npm run test:unit
npm run test:authz
```

The three role checks were navigation-only. Test helpers set browser local storage and use authentication; they did not submit forms that create business records. The user approved reversible QA changes, but none were needed in these selected checks.

## Route inventory and access policy

Canonical route declarations are in `src/App.tsx:214-310`. `/app/map` is guest-accessible. Other workspace paths are behind `TenantAuthGuard` and `RequireAuth`; tenant and super-admin pages have additional role guards. The live authenticated run verified only sign-in and `/app/map` for each role. All other private routes below remain **NOT VERIFIED as rendered pages**.

| Page group | Canonical route(s) | Access rule from route wiring | Runtime status |
| --- | --- | --- | --- |
| Landing/auth | `/`, `/sign-in`, `/sign-up`, `/register-tenant` | Public | Public smoke PASS |
| Source catalogue/detail | `/sources`, `/sources/:sourceId` | Public | Catalogue PASS; detail NOT RUN |
| Report verification | `/verify`, `/verify/:sealId` | Public | Base route PASS; seal-ID route NOT RUN |
| Map | `/app/map` | Guest-capable | Three roles: sign-in + canvas PASS; guest journey PARTIAL |
| General workspace | `/app/dashboard`, `/planning`, `/projects`, `/projects/:projectId`, `/tasks`, `/team`, `/permissions`, `/drawings`, `/annotations`, `/bookmarks`, `/watchlists`, `/saved-maps`, `/parcel/:parcelId`, `/deals`, `/areas`, `/areas/:areaId`, `/analytics`, `/compare`, `/verification`, `/profile`, `/data-status`, `/library`, `/heritage`, `/appeals`, `/rezoning-wizard`, `/planning/wizard` | Authenticated; tenant guard also applies | NOT VERIFIED as rendered pages |
| Tenant administration | `/app/tenant-dashboard`, `/team/invite`, `/team/:uid/edit`, `/roles`, `/roles/new`, `/roles/:roleId/edit`, `/settings`, `/workspaces`, `/admin-workspaces` | Tenant admin or super admin on role-gated routes | NOT VERIFIED |
| Platform administration | `/app/admin-dashboard`, `/admin-tenants`, `/admin-users`, `/admin-roles`, `/admin-impersonation-logs` | Super admin | NOT VERIFIED |
| Compatibility redirects | `/signin`, `/signup`, `/app/feature-verification`, root admin aliases, `/app` index | Redirects in `App.tsx` | Not individually asserted |

The existing 34-URL live smoke includes non-canonical paths such as `/app/3d`, `/app/super-admin`, `/app/tenants`, `/app/tenant-users`, and `/app/area-index`; canonical routes include `/app/map3d`, `/app/admin-dashboard`, `/app/admin-tenants`, `/app/team`, and `/app/areas`. Because that test checks title/body but not final URL or expected page identity, those visits can pass through the catch-all or an auth redirect.

## Findings to fix

### Release blockers: accessibility and authorization trust

1. **Keyboard access to source cards — P1, source finding.** `src/pages/SourcesPage.tsx:287-302` uses a clickable `motion.div` for source navigation. It is not a link/button and lacks keyboard activation semantics. Replace the navigation target with a real link (or button if it performs an action), preserve visible focus, and test Tab/Enter/Space behavior. Similar repeated source-card patterns are present later in this page.
2. **Keyboard access to verification drop zone — P1, source finding.** `src/pages/VerifyReportPage.tsx:388-400` makes a `div` clickable while its file input is hidden. Provide a labelled keyboard-operable trigger, associate the input and help text, and announce selected-file and error state.
3. **Security verification reports success without an independent security assertion — P1, trust finding.** `src/pages/app/FeatureVerificationPage.tsx:170-202` reports tenant isolation as passed/100% healthy after a delayed Firestore query, without demonstrating a cross-tenant negative test. `:238-247` fabricates an impersonation ledger in client code and labels it compliant. Replace these with server/rules-backed evidence and explicit provenance, or label the UI as a non-security demo and remove the success/compliance claim. Do not use this page as evidence that tenant isolation or audit immutability passed.
4. **Tenant settings presents client-generated values as API keys — P1, trust finding.** `src/pages/app/TenantSettingsPage.tsx:199-213` generates token-like content in the UI with `Math.random()` and component state. Remove the credential implication or issue/revoke real scoped credentials through an authenticated server endpoint with appropriate audit and secret-display behavior.

### High-priority interaction and route quality

5. **Duplicate report-verification request and race — P1.** `src/pages/VerifyReportPage.tsx:54-100`: form submission starts `fetchVerification` and navigates to the parameter route, whose effect starts the same request again. Use one request trigger and cancel/ignore stale results when the identifier changes. React's current guidance demonstrates cleanup/stale-result guards for async effects.
6. **Dynamic error is not announced — P2.** `src/pages/VerifyReportPage.tsx:207-218` renders an error without a live-region/alert semantic. Add an appropriate polite/assertive announcement and verify the message is read once without moving focus unexpectedly.
7. **Landing heading hierarchy — P2 accessibility.** The mobile Lighthouse run failed its heading-order audit on an `h4` in the parcel/cadastral search section. Inspect surrounding heading levels and correct skipped levels while preserving visual styling; verify with the accessibility tree and screen reader.
8. **Lighthouse robots fetch timed out — P2 measurement follow-up.** Lighthouse scored `robots-txt` 0 because its fetch timed out. A direct request to the same dev site returned HTTP 200 and `text/plain` with policy content. Re-run from a stable Lighthouse environment and confirm crawler access to the sitemap before treating this as a deployed robots defect.
9. **Private routes need explicit noindex behavior — P1 SEO/privacy check.** `src/hooks/useRouteMeta.ts:28-35` states that private surfaces need `noindex`, but source search found no `robots`/`noindex` metadata in `src/` or `index.html`. The current robots policy disallows `/app/` except `/app/map`; verify the rendered app response has an explicit noindex strategy and that protected content cannot be indexed. Public landing/source/verification pages need route-appropriate title, description, social metadata, canonical behavior, and crawlable content.
10. **Verification route metadata appears to fall back to the SPA default — P2 SEO.** `/verify` returned the generic `index.html` title in the live URL smoke; `VerifyReportPage` has no `useRouteMeta` call while the other public pages do. Provide a route-specific title/description and verify it after client navigation as well as direct load. Assess share metadata separately because `useRouteMeta` only updates title/description.
11. **Timer/listener cleanup needs a focused lifecycle pass — P2 stability.** `FeatureVerificationPage` has delayed async/state work at `:170` and `:238` without effect-scoped cleanup; `TenantSettingsPage` has success timers at `:190` and `:213`. Add cancellation/cleanup where the component can unmount before completion. Static review flags risk; a heap-growth leak was **not** measured.

## Performance, LCP, and measurement limits

- The mobile landing lab run recorded LCP 5.5 s, TBT 930 ms, and Speed Index 10.3 s; performance score was 49. This is a concerning single-route lab baseline, but it is not field data and does not establish that other pages share the same bottleneck.
- No route-level INP, repeated-run variance, or heap-growth measurement is available. The successful URL smoke waits for page DOM and text, not Web Vitals.
- Do not characterize a static-code risk (large component, timer, map import, or repeated state) as a measured performance defect. Use Lighthouse/DevTools traces on representative public and authenticated routes, at mobile and desktop viewports; compare cold/warm runs and record the exact environment.
- For map routes, measure the actual WebGL canvas and tile/API readiness. `playwright.config.ts` disables GPU; it cannot establish hardware-GPU performance. The separate app-map configuration uses SwiftShader and remains a software-rendered proxy, not device GPU evidence.
- The mobile audit was a single run. Repeat it on mobile/desktop and on representative source, verification, map, dashboard, and planning routes before treating the metrics as release acceptance results.

## UX and broader accessibility validation still required

- Run keyboard-only route navigation, focus order/return, dialogs, menus, tabs, and skip links; include reduced motion and zoom/reflow checks.
- Run axe/WCAG checks and manual screen-reader review for the source catalogue, PDF verification, map controls, data tables, and tenant/admin forms. Verify headings, labels/descriptions, names for icon buttons, contrast, error summaries, and loading/empty/partial/offline states.
- Capture representative desktop/mobile screenshots and an accessibility tree. Chrome DevTools MCP did not start because no X server was available, so there is no screenshot/DOM-tree evidence in this pass.
- Exercise route links from the actual application navigation, deep links, back/forward, unknown IDs, and role-denied redirects; check that every unauthorized response is a real denial and not a false success or ambiguous redirect.

## Existing-work and scope notes

At audit start, the checkout already contained unrelated modified code, untracked QA reports, untracked browser specs, and ignored `qa_artifacts/` outputs. Those files were not deliberately edited or removed. The selected authenticated suite writes collector JSON to fixed names in `qa_artifacts/`; some role collector files have timestamps from this run and similarly named files existed in the initial artifact listing. Their pre-run contents were not backed up, so prior artifact content may have been replaced. No code remediation was applied; remediation steps are proposed findings only.
