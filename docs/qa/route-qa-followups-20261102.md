<!--
FILE: docs/qa/route-qa-followups-20261102.md
PURPOSE: Track the remaining route QA and remediation work from the 2026-11-02 audit.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Initial task checklist; priorities reflect the user's instruction that accessibility and authorization trust are release blockers.
-->

# Route QA follow-up checklist — 2026-11-02

Source report: [route-navigation-accessibility-20261102.md](route-navigation-accessibility-20261102.md)

**Priority rule:** keyboard/accessibility barriers and authorization/trust false assurances block release. The user also wants full SEO coverage for public pages and `noindex` checks for authenticated pages. Route behavior for each role and measured performance remain open.

## Completed in this pass

- [x] Inventory canonical public, workspace, tenant-admin, super-admin, and redirect routes from `src/App.tsx`.
- [x] Run six auth-free public route loads against the dev deployment.
- [x] Run the existing 34-URL load smoke and record that its route list/assertions do not prove page identity or authenticated rendering.
- [x] Sign in as each supplied role and verify the `/app/map` canvas using the existing browser harness.
- [x] Run existing unit suite (7 tests) and authorization suite (68 tests).
- [x] Run the quality regression suite (316 tests), documentation-link gate, and governance containment gate.
- [x] Run one Lighthouse 13.5.0 mobile lab audit on the public landing page; capture LCP, performance, accessibility, and SEO results in the source report.
- [x] Record source-backed accessibility, auth-trust, UX, lifecycle, and SEO findings without changing product code.

## Release blockers — fix and verify

- [ ] Replace clickable source-card containers with accessible links/buttons; prove keyboard navigation and focus behavior.
- [ ] Make the PDF verification file chooser keyboard accessible; associate instructions/errors and announce state changes.
- [ ] Correct the landing-page heading-level skip reported by Lighthouse; verify the full heading outline.
- [ ] Replace or explicitly label the simulated tenant-isolation and impersonation-ledger UI; no synthetic result may claim a real security test passed.
- [ ] Remove the API-key appearance from client-generated random tokens or replace it with a real, scoped, server-issued credential flow.
- [ ] Run deployed/local route access matrix with positive and negative cases for super admin, tenant admin, standard user, and anonymous visitor. Record final URL, page identity, and denial reason for every protected route.

## High-priority interaction and SEO work

- [ ] Remove duplicate verification fetches and guard against stale responses when a seal ID changes.
- [ ] Announce verification errors accessibly and verify focus remains predictable.
- [ ] Add/verify `noindex` on all private workspace surfaces without blocking public content from search.
- [ ] Re-run Lighthouse robots fetch in a stable environment. The audit timed out fetching `robots.txt`; a direct HTTP request returned 200 text/plain, so no malformed-file defect is established.
- [ ] Add/verify route-specific title and description for `/verify`, `/verify/:sealId`, `/sources/:sourceId`, and other public deep links; audit canonical and social metadata.
- [ ] Replace the live URL smoke's stale/nonexistent route list with canonical route paths and assertions for expected heading/component and final URL.

## Measurement and broad QA — pending

- [ ] Complete Lighthouse on public landing at mobile and desktop; record LCP, CLS, INP/TBT, performance, accessibility, and SEO with the report artifacts.
- [ ] Measure representative authenticated map, dashboard, source/detail, and planning routes after sign-in; capture cold/warm data and exact browser/viewport/network profile.
- [ ] Use a real browser DevTools trace and heap snapshots across repeated route mount/unmount cycles. Current Chrome DevTools MCP startup failed for lack of an X server; arrange a supported interactive-browser environment.
- [ ] Run automated WCAG checks and manual keyboard/screen-reader review across public forms, tables, map controls, tabs, dialogs, role forms, and error/empty/offline states.
- [ ] Capture desktop and narrow mobile screenshots/accessibility trees; inspect responsive overflow, focus visibility, contrast, reduced motion, and zoom/reflow.
- [ ] Review effect/listener/timer cleanup on the reported pages; add lifecycle tests for timers, subscriptions, fetch cancellation, and route changes.
- [ ] Re-run affected unit/auth tests and `npm run docs:links`, `npm run governance:gate -- --dir .`; record exact outputs in the report.

## Tracking note

The connected ClickUp workspace currently exposes only generic sample lists and returned no matching CapeWise QA tasks. No task was created in an unrelated list. This checklist is the reviewable local task record until the project task list is identified.
