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
| Temporary canonical route sweep: super-admin and standard-user | **PARTIAL — 51 URLs each** | All route navigations completed; final paths matched the canonical paths except for the declared `/app/feature-verification` redirect. Zero Playwright navigation exceptions, page exceptions, or failed HTTP responses for either role. One console-error route for super-admin and two for standard user were observed. | No business interactions; not a visual/a11y audit. Runs used 250 ms after DOMContentLoaded and checked URL/title/first `h1`, so delayed content can be missed. |
| Temporary role-gated route sweep: tenant-admin + standard-user | **PASS — 28/28** | Tenant admin reached all 9 tenant-admin paths and received an “Access restricted” heading on all 5 super-admin paths. Standard user received “Access restricted” on all 14 tenant/super-admin paths. Zero visit exceptions, page exceptions, console-error routes, or failed HTTP responses. | Backend/rules parity and authorization to protected API data remain separate checks. |
| `npm run test:unit` | **PASS — 7 tests** | Existing utility, hook, fetch, and ParcelDetailPage unit assertions passed. | Coverage of most requested pages; only ParcelDetailPage among the listed app pages is represented. |
| `npm run test:authz` | **PASS — 68 tests** | Existing route parity, role guard, server guard, Firestore static, and tenant guard tests passed. | Live browser role-denial behavior for every route or deployed rules/data parity. |
| `npm run test:quality` | **PASS — 316 tests** | Existing PBI and quality-regression suites passed. | Does not replace page-level browser and a11y checks. |
| `npm run docs:links` | **PASS — 0 gating failures** | 2,476 relative links checked across 1,028 markdown files; 7 vendored upstream links are reported as non-gating. | Does not prove semantic correctness of every link target. |
| `npm run governance:gate -- --dir .` | **PASS** | 722 candidate paths; no internal governance marker in user-reachable text. | Does not review product claims for factual accuracy. |
| Chrome DevTools interactive session | **NOT RUN** | Tool reported no X server. | Screenshots, browser accessibility tree, DevTools trace, and heap snapshot. Lighthouse was run separately from the local CLI. |
| Lighthouse mobile landing audit, Lighthouse 13.5.0 | **PARTIAL — one simulated run** | Landing `/` scored Performance **49**, Accessibility **98**, SEO **92**. FCP **1.3 s**, LCP **5.5 s**, TBT **930 ms**, Speed Index **10.3 s**, CLS **0**. Lighthouse identified the hero paragraph as the LCP node and reported about **6.45 s element render delay** in its LCP breakdown. | One lab run on the dev deployment is not field Web Vitals or a stable baseline; it does not cover other public routes or authenticated pages. |
| Lighthouse mobile Sources audit, Lighthouse 13.5.0 | **PARTIAL — one simulated run** | `/sources` scored Performance **49**, Accessibility **100**, SEO **92**. FCP **5.0 s**, LCP **8.0 s**, TBT **350 ms**, Speed Index **12.2 s**, CLS **0**. Lighthouse reported about **3.0 s TTFB** and **8.6 s element render delay** in its LCP breakdown. | Single run only; scores depend on dev-host/network conditions and are not field measurements. Other source-detail and authenticated pages were not profiled. |
| Lighthouse mobile guest map audit, Lighthouse 13.5.0 | **PARTIAL — one simulated run** | `/app/map` scored Performance **43**, Accessibility **96**, SEO **100**. FCP **1.2 s**, LCP **5.6 s**, TBT **2,860 ms**, Speed Index **7.3 s**, CLS **0**. Lighthouse found “Load interactive map” at **3.22:1** contrast; normal-size text requires **4.5:1**. | Single run; no authenticated map studio, real GPU, field Web Vitals, or heap lifecycle data. |
| axe-core 4.14.0, WCAG 2.0–2.2 A/AA tags | **COMPLETE SCAN — 51/51 routes** | On the super-admin visible page set, 29 routes had violations: one critical `button-name` node, 52 serious `color-contrast` nodes across 28 routes, and 24 serious `label-content-name-mismatch` nodes across 24 routes. | Six routes initially timed out at 16 s; all six were retried and scanned successfully. Desktop automation only; no manual keyboard/screen-reader review. Reports store selectors/counts, not rendered text. |
| Chrome CDP JS-heap sample, three map/planning SPA cycles | **PARTIAL — trend sample** | Post-GC heap went from **17.48 MB** baseline to **20.11 MB** after the third map return; each planning state had **0 canvas** and each map state had **1 canvas**. | About **2.63 MB** growth after only three cycles can be cache/retained work or a leak; no heap snapshot or longer soak test to identify cause. Software-rendered browser only. |

The Lighthouse JSON was written outside the repo to `/tmp/capewise-lighthouse-mobile-20261102.json`. It reports a heading-order failure on a landing-page `h4` heading. Its `robots-txt` audit explanation is **“Fetch of robots.txt failed: Timed out fetching resource”**, not a syntax error. A separate read-only HTTP request returned status 200 with `text/plain` and a robots policy disallowing `/app/` and `/api/`; investigate the Lighthouse fetch timeout, but do not label the deployed file malformed based on this run.

The axe route summaries are `/tmp/capewise-axe-route-sweep-20261102.json` plus `/tmp/capewise-axe-timeout-retry-20261102.json`; combined results cover all 51 routes. Repeated contrast selectors map to the shared sidebar at `src/components/layout/CollapsibleSidebar.tsx:274-300` (small “View Mode” copy and browse-mode button) across admin/tenant routes; additional contrast nodes were page headings. One unlabeled button appeared on the unknown-seal verification state. The scan did not retain failure messages or node text; run focused reproductions before changing those controls.

The heap sample is `/tmp/capewise-map-memory-sample-20261102.json`. During SPA navigation from `/app/map` to `/app/planning`, the map canvas count went to zero. That is evidence the current route transition unmounts the map; the user selected keeping it mounted with rendering paused for adjacent studios. The heap trend is not a confirmed leak.

The final mobile Lighthouse frame was extracted to `/tmp/capewise-landing-mobile-20261102.jpg` for visual inspection. It shows readable dark-editorial hero copy and prominent CTAs, with a substantial vertical gap between the compact navigation rows and the hero label; the first valuation card is only partly visible at the bottom of the captured viewport. The user confirmed the map/data value should appear higher on mobile. This is a UX preference, not a measured layout-shift defect.

The guest-map final mobile frame is available at `/tmp/capewise-map-mobile-20261102.jpg`. It shows a centered “Load interactive map” CTA and several compact floating control groups. The image is before activating that CTA; map tiles, keyboard operation, touch target sizing, and post-load layout remain unverified.

Commands used for the passing scripted checks:

```text
PLAYWRIGHT_BASE_URL=https://capewise-fd-dev.web.app npx playwright test e2e-verification/live-public-routes.spec.ts --config=playwright.config.ts --project=chromium-desktop --reporter=list
npx playwright test e2e-verification/live-full-pages.spec.ts --config=playwright.config.ts --project=chromium-desktop --reporter=list
DEV_TEST_* role environment values (kept out of this report) PLAYWRIGHT_BASE_URL=https://capewise-fd-dev.web.app npx playwright test e2e-verification/live-deploy-verification.spec.ts --config=playwright.config.ts --project=chromium-desktop --grep '01 sign in|02 /app/map' --reporter=list
npm run test:unit
npm run test:authz
```

All authenticated checks were navigation-only. Helpers set browser local storage and authenticate; they did not submit forms that create business records. The user approved reversible QA changes, but none were needed. Sanitized temporary summaries are at `/tmp/capewise-route-sweep-20261102.json` (super-admin rows; the attempted tenant continuation was interrupted), `/tmp/capewise-standard-route-sweep-20261102.json`, and `/tmp/capewise-role-gates-20261102.json`.

## Route inventory and access policy

Canonical route declarations are in `src/App.tsx:214-310`. `/app/map` is guest-accessible. Other workspace paths are behind `TenantAuthGuard` and `RequireAuth`; tenant and super-admin pages have additional role guards. The super-admin and standard-user route sweeps visited all 51 canonical route/test-parameter URLs. Tenant-admin checks covered all 14 role-gated paths, in addition to its sign-in/map smoke. This verifies basic route resolution and the tested UI denial states; it does not verify business interactions or data mutations.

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

The standard-user sweep observed “Access restricted” for every tenant-admin and super-admin URL while retaining the requested URL. Tenant-admin was restricted on the five super-admin URLs. This is the current UI behavior; API and database authorization remain governed by separate tests and are not proven by a browser heading.

The existing 34-URL live smoke includes non-canonical paths such as `/app/3d`, `/app/super-admin`, `/app/tenants`, `/app/tenant-users`, and `/app/area-index`; canonical routes include `/app/map3d`, `/app/admin-dashboard`, `/app/admin-tenants`, `/app/team`, and `/app/areas`. Because that test checks title/body but not final URL or expected page identity, those visits can pass through the catch-all or an auth redirect.

## Findings to fix

### Release blockers: accessibility and authorization trust

1. **Keyboard access to source cards — P1, source finding.** `src/pages/SourcesPage.tsx:287-302` uses a clickable `motion.div` for source navigation. It is not a link/button and lacks keyboard activation semantics. Replace the navigation target with a real link (or button if it performs an action), preserve visible focus, and test Tab/Enter/Space behavior. Similar repeated source-card patterns are present later in this page.
2. **Keyboard access to verification drop zone — P1, source finding.** `src/pages/VerifyReportPage.tsx:388-400` makes a `div` clickable while its file input is hidden. Provide a labelled keyboard-operable trigger, associate the input and help text, and announce selected-file and error state.
3. **Map CTA contrast fails WCAG AA — P1, measured mobile finding.** The guest map's “Load interactive map” button is rendered at **3.22:1** against its blue background in Lighthouse. Increase contrast to at least **4.5:1** for normal-size text and verify the hover/focus/disabled states too. Evidence: `/tmp/capewise-lighthouse-map-mobile-20261102.json`.
4. **Security verification reports success without an independent security assertion — P1, trust finding.** `src/pages/app/FeatureVerificationPage.tsx:170-202` reports tenant isolation as passed/100% healthy after a delayed Firestore query, without demonstrating a cross-tenant negative test. `:238-247` fabricates an impersonation ledger in client code and labels it compliant. Replace these with server/rules-backed evidence and explicit provenance, or label the UI as a non-security demo and remove the success/compliance claim. Do not use this page as evidence that tenant isolation or audit immutability passed.
5. **Tenant settings presents client-generated values as API keys — P1, trust finding.** `src/pages/app/TenantSettingsPage.tsx:199-213` generates token-like content in the UI with `Math.random()` and component state. Remove the credential implication or issue/revoke real scoped credentials through an authenticated server endpoint with appropriate audit and secret-display behavior.

### High-priority interaction and route quality

6. **Duplicate report-verification request and race — P1.** `src/pages/VerifyReportPage.tsx:54-100`: form submission starts `fetchVerification` and navigates to the parameter route, whose effect starts the same request again. Use one request trigger and cancel/ignore stale results when the identifier changes. React's current guidance demonstrates cleanup/stale-result guards for async effects.
7. **Dynamic error is not announced — P2.** `src/pages/VerifyReportPage.tsx:207-218` renders an error without a live-region/alert semantic. Add an appropriate polite/assertive announcement and verify the message is read once without moving focus unexpectedly.
8. **Landing heading hierarchy — P2 accessibility.** The mobile Lighthouse run failed its heading-order audit on an `h4` in the parcel/cadastral search section. Inspect surrounding heading levels and correct skipped levels while preserving visual styling; verify with the accessibility tree and screen reader.
9. **Lighthouse robots fetch timed out — P2 measurement follow-up.** Lighthouse scored `robots-txt` 0 because its fetch timed out. A direct request to the same dev site returned HTTP 200 and `text/plain` with policy content. Re-run from a stable Lighthouse environment and confirm crawler access to the sitemap before treating this as a deployed robots defect.
10. **Private/app routes need explicit noindex behavior — P1 SEO/privacy check.** `src/hooks/useRouteMeta.ts:28-35` states private surfaces need `noindex`, but source search found no `robots`/`noindex` metadata in `src/` or `index.html`. The deployed robots policy disallows `/app/` except `/app/map`; the user confirmed that even this guest-capable workspace route must stay noindex. Add/verify a rendered robots directive that crawlers can read on `/app/map` and protected app pages, while keeping public landing/source/verification content indexable. Do not assume a robots disallow is equivalent to a noindex directive.
11. **Verification route metadata appears to fall back to the SPA default — P2 SEO.** `/verify` returned the generic `index.html` title in the live URL smoke; `VerifyReportPage` has no `useRouteMeta` call while the other public pages do. Provide a route-specific title/description and verify it after client navigation as well as direct load. Assess share metadata separately because `useRouteMeta` only updates title/description.
12. **Timer/listener cleanup needs a focused lifecycle pass — P2 stability.** `FeatureVerificationPage` has delayed async/state work at `:170` and `:238` without effect-scoped cleanup; `TenantSettingsPage` has success timers at `:190` and `:213`. Add cancellation/cleanup where the component can unmount before completion. Static review flags risk; a heap-growth leak was **not** measured.
13. **Non-blocking route-smoke errors need reproduction — P2 QA follow-up.** The route sweeps recorded one console-error route for super-admin (the deliberately nonexistent project detail ID) and two for standard user (that same test ID plus `/app/annotations`, which recorded three console errors). No raw console text was retained, no HTTP failures/page exceptions occurred, and both routes stayed loaded. Re-run those cases with privacy-scrubbed diagnostic capture before assigning a product defect.
13. **The concurrent `live-lighthouse.spec.ts` is not a Lighthouse audit — P1 QA evidence integrity.** `e2e-verification/live-lighthouse.spec.ts:69-107` hard-codes FCP/LCP/CLS/FID to zero, tries to call an optional `chrome.lighthouse.run` from page JavaScript, and prints `N/A` without failing when that API is unavailable. It also repeats the `onlyCategories` key. The suite's `Lighthouse Scan Complete` label can therefore overstate what was measured. Its route list at `:4-38` also includes stale paths. Replace it with the actual Lighthouse CLI/DevTools runner and assert real results; scrub console/network output before persisting it (`:109-115`). This concurrent file was inspected only and was not edited or executed.
14. **Shared sidebar contrast needs correction — P1, multi-route axe result.** axe found repeated contrast violations at the “View Mode” label and browse-mode button selectors in `src/components/layout/CollapsibleSidebar.tsx:274-300`; other violations hit page `h2` headings. Choose token pairs that meet WCAG AA in light/dark and hover states, then rerun targeted axe and visual checks. Lighthouse independently found the map CTA at 3.22:1.
15. **Verification state has an unnamed button — P1, critical axe result.** On `/verify/QA-UNKNOWN-SEAL`, axe found one button with no accessible name. Inspect the error/result state in `VerifyReportPage`, provide an accurate accessible name, and verify with keyboard and screen reader. The route used a deliberately nonexistent test seal, so confirm the same control on a valid seal response if available.
16. **Visible label and accessible name mismatch across workspace pages — P1, serious axe result.** axe reported one `label-content-name-mismatch` node on 24 routes with a shared `.py-3` selector. Capture the exact rendered control and its visible/accessibility names, then make the accessible name include the visible text. Text was deliberately not persisted in the route summary.
17. **Map lifecycle differs from the user-selected navigation behavior — P2.** The CDP sample found zero map canvases in `/app/planning` after leaving `/app/map`, then one on return. The user selected retaining the map and pausing rendering across adjacent studios. Design and verify a retained-map lifecycle with correct pause/resume, cleanup when leaving `/app/*`, low-memory fallback, and preserved camera/filter state.
18. **Heap rises over a short route cycle — P2 investigation.** Forced-GC JS heap grew about 2.63 MB from baseline across three map/planning round trips. This is a small-sample signal only; compare longer repeated cycles and heap snapshots before calling it a leak or optimizing caches.

## Performance, LCP, and measurement limits

- Mobile lab LCP was 5.5 s on landing, 8.0 s on Sources, and 5.6 s on guest map; TBT was 930 ms, 350 ms, and 2,860 ms respectively. The user set **field p75 LCP ≤2.5 s across all routes** as the sign-off target; these lab runs diagnose, but do not pass/fail that field target.
- No field p75, INP, repeated-run variance, or long heap soak is available. The short CDP heap sample is not a leak verdict; the successful URL smoke itself waits for page DOM and text, not Web Vitals.
- Do not characterize a static-code risk (large component, timer, map import, or repeated state) as a measured performance defect. Use Lighthouse/DevTools traces on representative public and authenticated routes, at mobile and desktop viewports; compare cold/warm runs and record the exact environment.
- For map routes, measure the actual WebGL canvas and tile/API readiness. `playwright.config.ts` disables GPU; it cannot establish hardware-GPU performance. The separate app-map configuration uses SwiftShader and remains a software-rendered proxy, not device GPU evidence.
- The mobile audit was a single run. Repeat it on mobile/desktop and on representative source, verification, map, dashboard, and planning routes before treating the metrics as release acceptance results.

## UX and broader accessibility validation still required

- Run keyboard-only route navigation, focus order/return, dialogs, menus, tabs, and skip links; include reduced motion and zoom/reflow checks.
- Run axe/WCAG checks and manual screen-reader review for the source catalogue, PDF verification, map controls, data tables, and tenant/admin forms. Verify headings, labels/descriptions, names for icon buttons, contrast, error summaries, and loading/empty/partial/offline states.
- Capture screenshots for other representative routes and an accessibility tree. The mobile landing screenshot is embedded in the Lighthouse report and extracted under `/tmp`; Chrome DevTools MCP did not start because no X server was available, so no DOM-tree, full-page, or route-by-route visual evidence exists yet.
- Exercise route links from the actual application navigation, deep links, back/forward, unknown IDs, and role-denied redirects; check that every unauthorized response is a real denial and not a false success or ambiguous redirect.
- The direct route sweeps used a fixed test ID for project/team/role detail pages. They observed no `h1` within the short settle window on project, team-user-edit, and role-edit pages. Confirm whether these pages intentionally use another heading/empty-state structure before classifying a defect.

## Existing-work and scope notes

At audit start, the checkout already contained unrelated modified code, untracked QA reports, untracked browser specs, and ignored `qa_artifacts/` outputs. Those files were not deliberately edited or removed. The selected authenticated suite writes collector JSON to fixed names in `qa_artifacts/`; some role collector files have timestamps from this run and similarly named files existed in the initial artifact listing. Their pre-run contents were not backed up, so prior artifact content may have been replaced. No code remediation was applied; remediation steps are proposed findings only.

During this audit, additional untracked QA planning/status/route/interview documents and a Lighthouse spec appeared, and several debug specs became deleted in `git status`. They were not edited by this audit. The status ledger (`docs/qa/QA_RUN_STATUS.md:3-21`) reports 24/44 routes audited, while this run reports URL/role matrices using different units; reconcile the denominator and evidence before merging status claims. The decision register (`docs/qa/INTERVIEW_DECISIONS.md:11-34`) labels three architectural choices approved/locked. This audit recorded user direction on map retention, stale cached values, and revocation handling. Those answers differ from the register's authorization of synthesized indicators and its silent-refresh description; the current user answers take precedence. The concurrent register remains untouched and needs owner-led reconciliation.

### User interview checkpoints recorded for this audit

- Accessibility and authorization/trust false assurances are release blockers.
- Public routes receive full SEO review; authenticated routes should be checked for `noindex` and metadata leakage.
- Reversible test changes are allowed, although this run did not create business records.
- For adjacent map-to-studio navigation, the user selected keeping the map mounted and pausing rendering.
- For upstream spatial-feed outages, the user selected showing cached values only when clearly marked stale/unverified, with an explicit refresh action. This does not authorize presenting synthesized estimates as observed provider data.
- For the mobile landing hero, the user selected moving map/data value higher in the first viewport.
- For role/tenant revocation during an open session, the user selected immediately blocking protected actions, preserving the draft locally, and clearing tenant data.
- For the guest-capable `/app/map` route, the user selected `noindex` because it is an interactive workspace surface.
- For LCP sign-off, the user selected field p75 **≤2.5 s across all routes**; Lighthouse lab runs diagnose issues but do not determine sign-off.
