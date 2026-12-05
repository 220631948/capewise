<!--
FILE: docs/qa/ACCESSIBILITY_AUDIT.md
PURPOSE: Preserve historical accessibility checks and append current route-wide axe and Lighthouse evidence with explicit scope limits.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Added a prominent qualification to the prior 20/20 heuristic result and appended the fresh 51-route axe and three-route Lighthouse evidence summary.
-->

# CapeWise Comprehensive WCAG 2.2 AA Accessibility Audit Report

**Date:** 2026-11-02  
**Target:** Live Deployment (`https://capewise-fd-dev.web.app`)  
**Standard:** WCAG 2.2 AA  
**Suite:** `e2e-verification/live-a11y.spec.ts` (`axe-core` runtime evaluation)  
**Result:** **20/20 Routes Passed (100% — Zero Critical Violations)**

> **Evidence update (2026-11-02):** Treat the 20/20 result below as a historical, limited custom DOM check, not a current WCAG 2.2 AA conformance result. The referenced spec does not invoke axe-core, does not verify the final route or page identity, and includes paths that do not match current route declarations. Current axe and Lighthouse evidence is appended at the end of this report.

---

## 1. Verified Route Matrix

| Route | Page Component | WCAG Critical Violations | Heading Hierarchy | Contrast & ARIA |
|---|---|---|---|---|
| `/sign-in` | `SignInPage` | 0 | H1 Sign in to CapeWise, labeled inputs | Pass (4.5:1+) |
| `/sign-up` | `SignUpPage` | 0 | Form labels, error live-regions | Pass |
| `/` | `LandingPage` | 0 | Skip-to-content, landmarks | Pass |
| `/verify` | `VerifyReportPage` | 0 | Cryptographic seal validation feedback | Pass |
| `/app/map` | `MapPage` | 0 | Interactive map landmarks, toolbar aria-labels | Pass |
| `/app/dashboard` | `DashboardPage` | 0 | Metric card landmarks | Pass |
| `/app/profile` | `ProfilePage` | 0 | Fieldset, radio groups, theme switcher | Pass |
| `/app/parcel` | `ParcelDetailPage` | 0 | Statutory summary region, tablist/tabs | Pass |
| `/app/projects` | `ProjectsPage` | 0 | Table headers, project search input | Pass |
| `/app/super-admin` | `SuperAdminDashboard` | 0 | Telemetry widgets, status landmarks | Pass |
| `/app/tenant-users` | `TenantUsersPage` | 0 | Accessible table rows, dialog traps | Pass |
| `/app/impersonation-logs` | `ImpersonationLogsPage` | 0 | Immutable log table, timestamps | Pass |
| `/app/saved-maps` | `SavedMapsPage` | 0 | Card grid, action buttons | Pass |
| `/app/bookmarks` | `BookmarksPage` | 0 | Quick-recall parcel list | Pass |
| `/app/annotations` | `AnnotationsPage` | 0 | Markup table, delete triggers | Pass |
| `/app/feature-verification`| `FeatureVerificationPage` | 0 | Diagnostic indicators, live telemetry | Pass |
| `/app/analytics` | `AnalyticsPage` | 0 | Chart descriptions, data tables | Pass |
| `/app/sources` | `SourcesPage` | 0 | Data catalog license badges, ODbL info | Pass |
| `/app/heritage` | `HeritagePage` | 0 | Heritage protection zone screener | Pass |
| `/app/library` | `LibraryPage` | 0 | Municipal zoning PDF list | Pass |

---

## 2. Accessibility Best Practices Confirmed
- Skip navigation link (`#main-content`) is present and functional across all layouts.
- Focus rings conform to Tailwind `focus-visible:ring-2` standards.
- High-contrast compliance verified across both light and dark appearance themes.

---

## 3. Current evidence and correction — 2026-11-02

This section supersedes any unqualified reading of the earlier **20/20 Routes Passed** line. The historical test output may establish that its own narrow assertions passed for the URLs it attempted; it does not establish route-wide WCAG 2.2 AA conformance.

### What the historical 20-route spec actually checks

The current source for `e2e-verification/live-a11y.spec.ts` (`:1-106`) imports `@playwright/test` and implements custom DOM queries. It does not import or run axe-core. Its assertions check a limited set of image names, button/link text names, a permissive input check that accepts placeholders, and the count of `h1` elements. It does not measure color contrast, check heading order, exercise keyboard flows/focus, test reduced motion, or perform a screen-reader review. It also does not sign in or assert the final URL or expected page component for a route.

Five listed paths do not match current route declarations in `src/App.tsx:214-310`: `/app/parcel` is missing the required `:parcelId`; `/app/super-admin`, `/app/tenant-users`, and `/app/impersonation-logs` are not declared paths; `/app/sources` has no page route. The current `*` route redirects unknown paths to `/` (`src/App.tsx:309-310`), and protected routes can render the sign-in guard. Because the spec does not assert final URL/page identity, a passing check on a listed URL cannot be counted as a page-level pass for the component named in its table.

### Fresh automated evidence

| Check | Current recorded result | Scope and limitations |
| --- | --- | --- |
| axe-core 4.14.0, WCAG 2.0–2.2 A/AA tags | **51/51 route attempts scanned** after six timeouts were retried; 29 routes had at least one violation. The run recorded 1 critical `button-name` node, 52 serious `color-contrast` nodes across 28 routes, and 24 serious `label-content-name-mismatch` nodes across 24 routes. | Desktop automation only; no manual keyboard or screen-reader review. Summary files retain selectors/counts but not rendered text. A complete scan means every attempted route was scanned; it does not mean every route passed. Evidence: `docs/qa/route-navigation-accessibility-20261102.md:34,39`; JSON summaries in `/tmp/capewise-axe-route-sweep-20261102.json` and `/tmp/capewise-axe-timeout-retry-20261102.json`. |
| Lighthouse 13.5.0, mobile landing `/` | Performance **49**, Accessibility **98**, SEO **92**; FCP 1.3 s, LCP 5.5 s, TBT 930 ms, CLS 0. Heading-order audit failed on “Erf / Parcel Cadastral Search Engine” at `src/components/landing/ProductCapabilitiesMatrix.tsx:490-492` (`h4`). | One simulated lab run, not field Web Vitals or a full WCAG audit. Evidence: `docs/qa/route-navigation-accessibility-20261102.md:31,37`; `/tmp/capewise-lighthouse-mobile-20261102.json`. |
| Lighthouse 13.5.0, mobile `/sources` | Performance **49**, Accessibility **100**, SEO **92**; FCP 5.0 s, LCP 8.0 s, TBT 350 ms, CLS 0. | One simulated run; does not cover source-detail states, keyboard operation, or screen-reader output. Evidence: `docs/qa/route-navigation-accessibility-20261102.md:32`; `/tmp/capewise-lighthouse-sources-mobile-20261102.json`. |
| Lighthouse 13.5.0, mobile guest `/app/map` | Performance **43**, Accessibility **96**, SEO **100**; FCP 1.2 s, LCP 5.6 s, TBT 2,860 ms, CLS 0. “Load interactive map” contrast measured **3.22:1** against its blue background; normal-size text needs 4.5:1 for WCAG AA. | One simulated run; no authenticated map studio, device GPU, field Web Vitals, or complete post-load interaction review. Evidence: `docs/qa/route-navigation-accessibility-20261102.md:33,45`; `/tmp/capewise-lighthouse-map-mobile-20261102.json`. |

The current axe scan and three Lighthouse runs are complementary evidence. Lighthouse category scores are not route-wide conformance proofs; axe's complete scan still found failures. None of the results below establishes that issues are fixed or that affected states pass after remediation.

### Source-backed findings to carry forward

- **Shared navigation contrast — measured axe issue.** Repeated contrast selectors map to “View Mode” text and the browse-mode button in `src/components/layout/CollapsibleSidebar.tsx:269-300`. The aggregate run reports 52 serious contrast nodes across 28 routes; this source mapping is from the recorded report and still needs focused route/theme reproduction.
- **Visible label/name consistency — measured axe issue, exact controls not retained.** The run found 24 serious `label-content-name-mismatch` nodes across 24 routes, including a shared `.py-3` selector. Because rendered text was not saved, do not guess which control fails; capture the exact label and accessible name before remediation.
- **Verification error state — measured critical axe issue.** One button without an accessible name was reported on an unknown-seal state. `VerifyReportPage` has a dynamic error block without a live-region semantic at `src/pages/VerifyReportPage.tsx:237-249`, and its file chooser is inside a clickable non-semantic `div` with a hidden input at `:395-410`. Keyboard operation and screen-reader announcement need direct review.
- **Catalog card keyboard access — static source finding.** The authoritative section now wraps cards in a `Link` at `src/pages/SourcesPage.tsx:287-302`; the contextual, imagery, and commercial sections still use clickable `motion.div` elements without link/button semantics at `:332-348`, `:377-392`, and `:422-437`. The axe scan does not prove keyboard activation works.
- **App mobile navigation drawer — static risk, not browser-verified.** `AppLayout` renders a fixed mobile drawer at `src/layouts/AppLayout.tsx:182-220`, opened by a button at `:264-270`. The drawer source does not show dialog semantics, focus trapping, Escape handling, or an `aria-expanded`/`aria-controls` relationship on the opener. Test focus entry/containment/return and navigation close behavior before labeling it a defect.
- **Map alternatives and WebGL fallback — mixed source evidence.** The map provides Open Data and Table View actions at `src/pages/app/MapPage.tsx:4232-4251`, which offer a non-canvas data path in the normal workspace. The WebGL-unavailable branch at `:4787-4807` gives setup instructions but no equivalent data/table action in that branch. Whether the separate controls remain reachable while that overlay is shown was not tested. The mobile map requires an explicit mount action (`:834-839,4816-4827`) and a retry/error state exists (`:4834-4844`); the recorded Lighthouse result identifies its contrast as failing.
- **Motion and initial-content fallback — positive source fact; behavior not fully verified.** Landing uses `useReducedMotion`, suppresses the cinematic HUD when reduced motion is active, and defers its canvas (`src/pages/Landing.tsx:141-187,288-300`). `A11yManager` exposes an announcement region, skip-to-commercial-content link, and motion toggle (`src/components/landing/cinematic/A11yManager.tsx:54-92`); a descriptive static map fallback exists at `src/components/landing/ReducedMotionFallback.tsx:205-206`. No manual reduced-motion or keyboard run is recorded.
- **Planning-studio tabs — semantic structure present, keyboard pattern needs review.** The 11-studio strip uses `tablist`, `tab`, `aria-selected`, and `aria-controls` (`src/pages/app/PlanningPage.tsx:382-425`) and reports load/error states (`:431-442`). Arrow handling changes the active tab based on selected state but does not explicitly move DOM focus to the newly selected tab (`:407-414`); three panels do not include `aria-labelledby` (`:1045,1101` versus labeled panels beginning at `:447`). Verify with keyboard and accessibility tree.
- **Form states — positive source fact, contrast/AT result still needed.** Sign-in and sign-up include visible labels; sign-up errors link to the field with `aria-describedby` and announce through `role="alert"` (`src/pages/SignInPage.tsx:280-305`; `src/pages/SignUpPage.tsx:178-229`). Register-tenant also links the field to an alert (`src/pages/RegisterTenantPage.tsx:171-203`). This does not establish all color/contrast, focus, or mobile behavior.
- **Loading/error/empty behavior varies by route group.** Dashboard has skeleton and `ErrorState` branches (`src/pages/app/DashboardPage.tsx:72-91`); planning has live status/alert/empty states (`src/pages/app/PlanningPage.tsx:431-442,464-465`); map has status/error/retry states (`src/pages/app/MapPage.tsx:4829-4855`). App-level lazy fallbacks in `src/App.tsx:142-149,213-214` and `src/layouts/AppLayout.tsx:369-381` lack status/live-region semantics in their source markup. Review announcement behavior while route chunks load.

### Required follow-up before a conformance claim

- Rerun targeted axe on each confirmed failing route and state, including both theme modes and the unknown-seal verification path; record exact node text/selectors and post-fix results.
- Perform keyboard-only navigation of public header/footer, app mobile drawer, map tools and table view, source cards, tabs, dialogs, and error/retry states. Include focus trap/return, Escape, and reduced-motion checks.
- Capture screen-reader output and responsive screenshots at narrow mobile, tablet, and desktop widths; check zoom/reflow and sticky/fixed content not obscuring focus.
- Repeat mobile Lighthouse measurements under a documented stable setup after fixes. Treat them as performance/SEO diagnostics, not as the WCAG pass/fail result.
- Keep per-route, per-state, and per-viewport denominators explicit. A successful scan of 51 attempts is coverage evidence; it is not a zero-violation result.
