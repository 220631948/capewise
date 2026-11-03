<!--
FILE: docs/qa/route-qa-followups-20261102.md
PURPOSE: Track the remaining route QA and remediation work from the 2026-11-02 audit.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Initial task checklist; priorities reflect the user's instruction that accessibility and authorization trust are release blockers.
-->

# Route QA follow-up checklist — 2026-11-02

Source report: [route-navigation-accessibility-20261102.md](route-navigation-accessibility-20261102.md)

**Priority rule:** keyboard/accessibility barriers and authorization/trust false assurances block release. The user also wants full SEO coverage for public pages and `noindex` checks for authenticated pages. Route behavior for each role and measured performance remain open.

## Interview decisions captured

- [x] Adjacent map-to-studio navigation: preserve the map instance and pause rendering while the user is in an adjacent app studio.
- [x] Upstream feed outage: show cached values only with clear stale/unverified provenance and a refresh action; this answer does not authorize synthetic values being presented as observations.
- [x] Mobile landing hero: move the map/data value higher in the first viewport.
- [x] SEO scope: keep the guest-capable `/app/map` route `noindex` because it is an interactive workspace surface.
- [x] LCP sign-off target: field p75 ≤2.5 s across routes; lab runs diagnose but do not determine sign-off.
- [x] Session behavior after role/tenant revocation: block protected actions immediately, preserve the draft locally, and clear tenant data.

## Completed in this pass

- [x] Inventory canonical public, workspace, tenant-admin, super-admin, and redirect routes from `src/App.tsx`.
- [x] Run six auth-free public route loads against the dev deployment.
- [x] Run the existing 34-URL load smoke and record that its route list/assertions do not prove page identity or authenticated rendering.
- [x] Sign in as each supplied role and verify the `/app/map` canvas using the existing browser harness.
- [x] Sweep all 51 canonical route/test-parameter URLs as super-admin and standard-user; record route resolution and console/page/network error counts.
- [x] Check all 14 tenant-admin/super-admin gated routes as tenant-admin and standard-user; confirm the observed “Access restricted” state for denied pages.
- [x] Run existing unit suite (7 tests) and authorization suite (68 tests).
- [x] Run the quality regression suite (316 tests), documentation-link gate, and governance containment gate.
- [x] Run one Lighthouse 13.5.0 mobile lab audit on the public landing page; capture LCP, performance, accessibility, and SEO results in the source report.
- [x] Run one Lighthouse 13.5.0 mobile lab audit on `/sources`; record LCP/performance/a11y/SEO results in the source report.
- [x] Run one Lighthouse 13.5.0 mobile lab audit on the guest map; record its LCP, TBT, contrast, and category scores in the source report.
- [x] Run axe-core 4.14.0 with WCAG A/AA tags over 51 route attempts; record rule counts and six timed-out routes in the source report.
- [x] Retry the six slow axe routes at 45 s; complete the combined 51/51 route scan.
- [x] Take a three-cycle Chrome CDP map/planning heap sample; record the 2.63 MB post-GC rise and canvas unmount observation as preliminary evidence.
- [x] Extract and inspect the landing page's mobile Lighthouse screenshot; desktop and route-by-route visual captures remain open.
- [x] Record source-backed accessibility, auth-trust, UX, lifecycle, and SEO findings without changing product code.

## Release blockers — fix and verify

- [ ] Replace clickable source-card containers with accessible links/buttons; prove keyboard navigation and focus behavior.
- [ ] Make the PDF verification file chooser keyboard accessible; associate instructions/errors and announce state changes.
- [ ] Correct the landing-page heading-level skip reported by Lighthouse; verify the full heading outline.
- [ ] Raise the map's “Load interactive map” contrast to at least 4.5:1 for normal text; verify hover, focus, and disabled states.
- [ ] Fix repeated sidebar/page contrast findings, the unnamed verification button, and visible-label/name mismatches; rerun axe on the affected routes.
- [ ] Replace or explicitly label the simulated tenant-isolation and impersonation-ledger UI; no synthetic result may claim a real security test passed.
- [ ] Remove the API-key appearance from client-generated random tokens or replace it with a real, scoped, server-issued credential flow.
- [ ] Extend the route matrix to anonymous direct links, navigation-menu journeys, and API/rules checks. Current live UI checks cover super-admin/standard-user route sets and tenant/standard role-gated paths; they do not prove deployed API/database authorization.

## High-priority interaction and SEO work

- [ ] Remove duplicate verification fetches and guard against stale responses when a seal ID changes.
- [ ] Announce verification errors accessibly and verify focus remains predictable.
- [ ] Add/verify `noindex` on all workspace surfaces including guest-capable `/app/map`; preserve indexing for public landing/source/verification routes.
- [ ] Re-run Lighthouse robots fetch in a stable environment. The audit timed out fetching `robots.txt`; a direct HTTP request returned 200 text/plain, so no malformed-file defect is established.
- [ ] Add/verify route-specific title and description for `/verify`, `/verify/:sealId`, `/sources/:sourceId`, and other public deep links; audit canonical and social metadata.
- [ ] Replace the live URL smoke's stale/nonexistent route list with canonical route paths and assertions for expected heading/component and final URL.
- [ ] Re-run `/app/annotations` and a project detail route with privacy-scrubbed console capture; the first run counted console errors but retained no raw text.
- [ ] Confirm heading/empty-state structure for project detail, tenant user-edit, and role-edit pages; the short route settle found no `h1` on those test IDs.
- [ ] Apply the user's mobile landing direction: bring the map/data value higher in the first viewport; compare the revised screenshot and verify CLS/a11y after implementation.

## Measurement and broad QA — pending

- [ ] Run Lighthouse on desktop landing and on verification, source detail, and authenticated routes; repeat mobile runs to assess variance and record LCP, CLS, INP/TBT, performance, accessibility, and SEO.
- [ ] Measure representative authenticated map, dashboard, source/detail, and planning routes after sign-in; capture cold/warm data and exact browser/viewport/network profile.
- [ ] Use a real browser DevTools trace and heap snapshots across repeated route mount/unmount cycles. Current Chrome DevTools MCP startup failed for lack of an X server; arrange a supported interactive-browser environment.
- [ ] Do manual keyboard/screen-reader review across public forms, tables, map controls, tabs, dialogs, role forms, and error/empty/offline states.
- [ ] Capture desktop and narrow mobile screenshots/accessibility trees; inspect responsive overflow, focus visibility, contrast, reduced motion, and zoom/reflow.
- [ ] Review effect/listener/timer cleanup on the reported pages; add lifecycle tests for timers, subscriptions, fetch cancellation, and route changes.
- [ ] Implement the user-selected retained-map/paused-render behavior for adjacent studios, then verify camera/filter persistence, cleanup on app exit, and a low-memory fallback.
- [ ] Run longer repeated route-cycle heap snapshots to determine whether the 2.63 MB rise is cache retention or a leak.
- [ ] Re-run affected unit/auth tests and `npm run docs:links`, `npm run governance:gate -- --dir .`; record exact outputs in the report.

## Tracking note

The connected ClickUp workspace currently exposes only generic sample lists and returned no matching CapeWise QA tasks. No task was created in an unrelated list. This checklist is the reviewable local task record until the project task list is identified.
