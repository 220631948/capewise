<!--
FILE: docs/performance/01-ROUTE-INVENTORY.md
PURPOSE: The complete, evidence-derived route and state inventory for the site-wide quality audit —
  what exists, who may reach it, what data it touches, and whether it is measurable.
LAST-VERIFIED: 2026-10-07 against src/App.tsx (58 path attributes), docs/specifications/03-APP-FLOW.md §4,
  dist-perf build output, and a live preview server on 127.0.0.1:4173.
CHANGE NOTES:
  - This table is the canonical PAGE registry for the audit: one row per route, numbered in
    src/App.tsx order. Do not renumber: the baseline and every after-run must address the same rows,
    or the before/after comparison is invalid.
  - ID reconciliation (2026-10-07): a parallel pass measured the deployed origin under its OWN
    numbering and left 22 reports at `artifacts/lh-page-<alias-id>-<formFactor>.json`. Those numbers
    are aliases, not defects. The report files were not renamed or edited (their filenames are the
    evidence trail). Match rows by ROUTE, never by number — §8 is the alias map.
  - Provenance disclosure: `artifacts/routes.json` and `artifacts/critical.json` previously held that
    pass's manifest. This audit overwrote both on 2026-10-07T13:22+0200 with the registry below.
    `docs/performance/` is untracked in git, so the overwritten manifests are NOT recoverable from
    history; their route set was reconstructed from the `requestedUrl` field inside the surviving
    reports. This was a process failure against the audit's own git discipline (inspect before
    writing) and is recorded here rather than left implicit.
  - Auth column reflects the guard wrappers actually present in App.tsx, not the intended policy.
    Several tenant/platform routes are reachable by a standard_user; that is an authorization finding
    (docs/specifications/06 IMP-001/003), not a documentation error here.
-->

# 01 · Route Inventory

**Purpose** — decide what must be measured. A page nobody can reach and a page that redirects are not
performance targets; a 7,183-line map page is.
**Audience** — performance/a11y engineers executing the matrix; QA selecting regression routes.
**Status** — CURRENT (measured inventory). Related: [00-EXECUTIVE-SUMMARY](./00-EXECUTIVE-SUMMARY.md),
[08-LIGHTHOUSE-BASELINE](./08-LIGHTHOUSE-BASELINE.md).

## 1. Guard legend (from `src/App.tsx`)

| Token | Element | Effect |
|---|---|---|
| `PL` | no wrapper | public; renders for everyone |
| `RQ` | `<RequireAuth>` | unauthenticated → `<Navigate to="/sign-in">` |
| `TA-u` | `<TenantAuthGuard>` | blocks until a tenant resolves; **no role check** |
| `AL` | `<AppLayout>` | shell chrome + sidebar; also where lazy boundaries sit |
| `S?` | in-component role test | the only role gate on most admin screens — and several are absent |
| lazy | `React.lazy` + Suspense | route-split boundary; determines per-route JS cost |

`*` → `/` (`App.tsx:299`) also swallows unknown `/app/*`, so an unauthenticated user typing an admin
URL lands on the public landing page rather than a 404. That matters for measurement: **PAGE-008 is a
real navigation cost, not an error page.**

## 2. Public and identity routes — measured

| ID | Route | Page | Auth | Role | Dynamic | Data source | Primary interaction | Testable |
|---|---|---|---|---|---|---|---|---|
| PAGE-001 | `/` | `Landing.tsx` | PL | guest | no | `/api/planning/*` proof card | scroll, hero WebGL paint | **yes** (critical ×3) |
| PAGE-002 | `/sign-in` | `SignInPage.tsx` | PL | guest | no | Firebase Auth | credential form | **yes** |
| PAGE-003 | `/sign-up` | `SignUpPage.tsx` | PL | guest | no | Firebase Auth | credential form | **yes** |
| PAGE-004 | `/register-tenant` | `RegisterTenantPage.tsx` | PL | guest | no | `/api/register-tenant` | multi-step form | **yes** |
| PAGE-005 | `/sources` | `SourcesPage.tsx` | PL | guest | no | source catalogue | 300 ms debounced search | **yes** |
| PAGE-006 | `/app/map` | `MapPage.tsx` (7,183 L) | **PL** (guest-allowed) | guest/any | no | tiles, CoCT ArcGIS, IndexedDB, Firestore | pan/zoom/pick/draw/agent | **yes** (critical ×3) |
| PAGE-007 | `/sources/:sourceId` | `SourceDetailPage.tsx` | PL | guest | **yes** | source record | read | **yes** (fixture below) |
| PAGE-008 | `*` (unmatched) | → `/` | PL | guest | no | none | read | **yes** |

`/signin` → `/sign-in` and `/signup` → `/sign-up` (`App.tsx:209,211`) are redirect-only aliases. They
are deliberately **not** separate PAGE rows: a redirect audit is a fetch, not a render. Their cost is
recorded against PAGE-002/003 as a redirect finding if Lighthouse reports one.

### Fixtures for parameterised routes

`/sources/:sourceId` and `/app/parcel/:parcelId` are each measured in three states, because one number
for a dynamic route hides the tail:

| State | Fixture | Why it matters |
|---|---|---|
| normal | a source id present in the shipped catalogue seed | the common path |
| empty/unknown | `C0160000000000` (well-formed, absent) | exercises the not-found render, not the happy path |
| error | same URL with the API host unreachable | distinguishes "slow" from "failing" |

The third state is measured only if it can be produced without touching shared data — see §6.

## 3. Work surfaces (authenticated) — inventoried, baseline pending session

| ID | Route | Page | Auth | Role | Dynamic | Data source | Primary interaction | Testable |
|---|---|---|---|---|---|---|---|---|
| PAGE-009 | `/app` | shell + role redirect | AL+RQ | any | no | profile | lands per role | blocked (§6) |
| PAGE-010 | `/app/dashboard` | `DashboardPage.tsx` | AL+TA-u+RQ | AU+ | no | Firestore, projects | cards, quick create | blocked |
| PAGE-011 | `/app/planning` | `PlanningPage.tsx` (1,222 L) | AL+TA-u+RQ | AU+ | no | `/api/planning/*` | 11 studio tabs | blocked |
| PAGE-012 | `/app/parcel/:parcelId` | `ParcelDetailPage.tsx` (148 kB chunk) | AL+TA-u+RQ | AU+ | **yes** | erfs, zoning, valuation | 9 tabs | blocked |
| PAGE-013 | `/app/deals` | `DealsPage.tsx` (1,130 L, 96 kB chunk) | AL+TA-u+RQ | AU+ | no | deals + Postgres | Kanban drag | blocked |
| PAGE-014 | `/app/compare` | `ComparePage.tsx` | AL+TA-u+RQ | AU+ | no | selection tray | weight + diff | blocked |
| PAGE-015 | `/app/analytics` | `AnalyticsPage.tsx` (1,960 L, 96 kB) | AL+TA-u+RQ | AU+ | no | BigQuery, sandboxes | charts (recharts 279 kB) | blocked |
| PAGE-016 | `/app/map3d` | `Map3DPage.tsx` | AL+TA-u+RQ | AU (SA blocked) | no | Google Maps 3D | orbit/tilt | blocked |
| PAGE-017 | `/app/projects` | `ProjectsPage.tsx` | AL+TA-u+RQ | AU+ | no | projects | list + create | blocked |
| PAGE-018 | `/app/projects/:projectId` | `ProjectDetailPage.tsx` (63 kB) | AL+TA-u+RQ | AU+ | **yes** | project, evidence | 4 tabs | blocked |
| PAGE-019 | `/app/library` | `LibraryPage.tsx` | AL+TA-u+RQ | AU+ | no | saved items | 5 tabs | blocked |
| PAGE-020 | `/app/drawings` | `DrawingsPage.tsx` | AL+TA-u+RQ | AU+ | no | drawings | CRUD | blocked |
| PAGE-021 | `/app/annotations` | `AnnotationsPage.tsx` | AL+TA-u+RQ | AU+ | no | annotations | CRUD | blocked |
| PAGE-022 | `/app/bookmarks` | `BookmarksPage.tsx` | AL+TA-u+RQ | AU+ | no | bookmarks | cards | blocked |
| PAGE-023 | `/app/watchlists` | `WatchlistsPage.tsx` | AL+TA-u+RQ | AU+ | no | watchlists, match logs | live updates | blocked |
| PAGE-024 | `/app/saved-maps` | `SavedMapsPage.tsx` | AL+TA-u+RQ | AU+ | no | saved views | gallery | blocked |
| PAGE-025 | `/app/tasks` | `TasksPage.tsx` | AL+TA-u+RQ | AU+ | no | tasks | drag reorder | blocked; **zero inbound links** |
| PAGE-026 | `/app/areas` | `AreaIndexPage.tsx` | AL+TA-u+RQ | AU+ | no | placeholder | read | blocked; self-labelled DEMO |
| PAGE-027 | `/app/areas/:areaId` | `AreaDetailPage.tsx` | AL+TA-u+RQ | AU+ | **yes** | 7 tabs (1 live) | read | blocked |
| PAGE-028 | `/app/heritage` | `HeritagePage.tsx` | AL+TA-u+RQ | AU+ | no | NHRA/HPOZ | screener (first step broken) | URL-only |
| PAGE-029 | `/app/rezoning-wizard` | `RezoningWizard.tsx` | AL+TA-u+RQ | AU+ | no | statutory rules | 5-step wizard | URL-only |
| PAGE-030 | `/app/planning/wizard` | same component | AL+TA-u+RQ | AU+ | no | as above | duplicate mount | URL-only |
| PAGE-031 | `/app/profile` | `ProfilePage.tsx` (626 L) | AL+TA-u+RQ | AU+ | no | profile + prefs | forms, theme | blocked |
| PAGE-032 | `/app/settings` | `TenantSettingsPage.tsx` (1,042 L, 33 kB) | AL+TA-u+RQ | **`S?` none — AU reaches it** | no | tenant config | 5 tabs | blocked |

## 4. Administration — inventoried; excluded from indexability, included in a11y

| ID | Route | Auth | Role reality | Testable |
|---|---|---|---|---|
| PAGE-033 | `/app/tenant-dashboard` | AL+TA-u+RQ, `S?` none | standard_user renders it | blocked |
| PAGE-034 | `/app/team` | AL+TA-u+RQ | `canManage` gates actions only | blocked |
| PAGE-035 | `/app/team/invite` | AL+TA-u+RQ | submit blocked by `owner`/`admin` vocabulary | blocked |
| PAGE-036 | `/app/team/:uid/edit` | AL+TA-u+RQ | as above | blocked |
| PAGE-037 | `/app/roles` · `/roles/new` · `/roles/:roleId/edit` | AL+TA-u+RQ | "owner only" is a client claim | blocked |
| PAGE-038 | `/app/permissions` | AL+TA-u+RQ | static catalogue | blocked |
| PAGE-039 | `/app/admin-dashboard` | AL+TA-u+RQ, `S?` fetch-only | AU reaches the shell | blocked |
| PAGE-040 | `/app/admin-tenants` | `S?` fetch-only | non-SA sees an infinite spinner | blocked |
| PAGE-041 | `/app/admin-users` | `S?` yes | SA | blocked |
| PAGE-042 | `/app/admin-roles` | `S?` none | static matrix | blocked |
| PAGE-043 | `/app/admin-impersonation-logs` | `S?` fetch-only | unreadable collection (see spec 03 FLOW-015) | blocked |
| PAGE-044 | `/app/workspaces` · `/app/admin-workspaces` | `S?` **dead** (function-as-boolean) | seat governance | blocked |
| PAGE-045 | `/app/data-status` | AL+TA-u+RQ | nav hides it, route does not | blocked |
| PAGE-046 | `/app/verification` | AL+TA-u+RQ | nav `adminOnly`, route open | blocked |
| PAGE-047 | `/auth/onboard` | RQ only, **outside `AppLayout`** | any signed-in user | blocked |

Bare `/admin-dashboard`, `/admin-tenants`, `/admin-users`, `/admin-roles`,
`/admin-impersonation-logs` redirect to their `/app/…` twins **outside** the shell (`App.tsx:292-296`),
so the hop renders without chrome. Not separate PAGE rows; recorded as redirect cost.

## 5. States that are not routes but change the numbers

Performance work that ignores these measures a page nobody uses.

| State | Where | Why it is audited |
|---|---|---|
| guest write attempt | PAGE-006 save/bookmark while signed out | triggers a rejected promise today (spec 03 FLOW-001) |
| layer-heavy map | PAGE-006 with cadastral + zoning + imported layers | the WebGL/tiling cost centre |
| drawer open | PAGE-006 → `RightDetailDrawer` (308 kB chunk) | lazy chunk arrival = LCP/TBT interaction |
| omnibar open | shell, Cmd/Ctrl+K | mounted eagerly in the header, not lazily |
| SSE streaming | PAGE-006 agent rail | long-lived connection during a load is a TBT risk |
| offline / slow | shell strip | service worker + `useNetworkStatus` path |
| empty vs data-heavy | PAGE-012, PAGE-018, PAGE-023 | skeleton/empty rendering affects CLS |
| dialog flows | delete confirms, import, export | focus trap + scroll lock affect perceived responsiveness |

## 6. What cannot be measured yet, and why

**Limitation (stated, not hidden).** 39 of 47 rows require an authenticated Firebase session. Lighthouse
against an anonymous browser gets redirected to `/sign-in` and would report the *landing* page's cost
three dozen times — a false baseline.

This is no longer a hypothesis. A deployed-origin pass requested 11 routes anonymously; 7 of them
landed on `/sign-in` (`finalDisplayedUrl` ≠ `requestedUrl` in
`artifacts/lh-page-009|010|021|025|029|037|038-*.json`). **Those 14 reports measure the sign-in page,
not the routes they name**, and are excluded from every metric table in this audit. They are kept
because they are the cheapest available proof that the client guard, not the server, is what blocks
measurement — and because a future harness must assert `landed === requested` before trusting a row.
The same rule now lives in `scripts/qa/perf-extract.mjs`, which emits a `BOUNCED` validity flag.

Authenticated measurement needs a real session, and the credential must never enter a report. Plan:
a Playwright login step reading a fixture from the gitignored environment, reusing the resulting
browser over CDP for Lighthouse, with credentials never written to any artifact. Until that harness
exists, `UNRESOLVED` is the honest value for rows marked *blocked*, and the **architecture**
conclusion does not depend on them: PAGE-001 and PAGE-006 already share the same eagerly preloaded
vendor graph (§7 of the bundle analysis), so the landing-page cost is shared-infrastructure cost.

**Second limitation — host contention (2026-10-07).** The audit machine (12 cores) ran at load average
**14.4** while these reports were produced, because parallel agent sessions were running browsers at
the same time (observed: two Lighthouse Chromium instances, one GPU process at 475 % CPU). Under those
conditions TBT and main-thread figures are not comparable across runs — the fingerprint is
`mainthread-work-breakdown → Other` dominating while `bootup-time` script evaluation stays small
(PAGE-002 desktop: Other 15,012 ms vs Script Evaluation 403 ms; TBT 11,136 ms on a page whose mobile
TBT is 399 ms, which is physically inverted). Timing medians therefore remain **UNRESOLVED** and are
being re-collected serially with a load gate. Payload, request-count, unused-JS-by-file, axe-failure,
console-error and metadata findings are **not** invalidated by load, and are reported as CURRENT.

**Data safety.** No production document is created, mutated, or deleted to obtain a fixture. Dynamic
routes use well-formed-but-absent ids for the empty state, and read-only paths for the normal state.
No real record is benchmarked; no seed is applied to the live project.

## 7. Inventory totals

| Category | Rows | Valid metrics | Redirect-only evidence | Unmeasured |
|---|---|---|---|---|
| Public + identity + unmatched (PAGE-001…008) | 8 | 4 (001, 002, 005, 006) | 0 | 4 (003, 004, 007, 008) |
| Work surfaces (PAGE-009…032) | 24 | 0 | 6 (010, 011, 013, 015, 019, 032) | 18 |
| Administration + diagnostics + onboarding (PAGE-033…047) | 15 | 0 | 1 (039) | 14 |
| **Total** | **47** | **4** | **7** | **36** |

Mobile and desktop are both audited for every measured row. Critical rows (PAGE-001, PAGE-006) take
three runs and are reported as medians with spread; the rest take two.

The 4 rows with valid metrics currently hold **one** run each against the deployed origin, not three.
Medians are outstanding (see §6 contention note). No table in this audit may claim a median until
`scripts/qa/perf-matrix.mjs` is re-run serially behind a load gate.

## 8. Alias map for the deployed-origin reports

The reports under `artifacts/` were written by a parallel pass that numbered its own rows. Filenames
are evidence and were not renamed. Use this table to resolve a filename to a canonical row — and match
on route, never on number.

| Canonical | Route | Alias ID in filename | Reports | Usable as route metrics? |
|---|---|---|---|---|
| PAGE-001 | `/` | 001 | `lh-page-001-{desktop,mobile}.json` | yes |
| PAGE-002 | `/sign-in` | 002 | `lh-page-002-{desktop,mobile}.json` | yes |
| PAGE-005 | `/sources` | 005 | `lh-page-005-{desktop,mobile}.json` | yes |
| PAGE-006 | `/app/map` | 008 | `lh-page-008-{desktop,mobile}.json` | yes |
| PAGE-010 | `/app/dashboard` | 009 | `lh-page-009-{desktop,mobile}.json` | **no — landed on `/sign-in`** |
| PAGE-011 | `/app/planning` | 010 | `lh-page-010-{desktop,mobile}.json` | **no — bounce** |
| PAGE-013 | `/app/deals` | 021 | `lh-page-021-{desktop,mobile}.json` | **no — bounce** |
| PAGE-015 | `/app/analytics` | 025 | `lh-page-025-{desktop,mobile}.json` | **no — bounce** |
| PAGE-019 | `/app/library` | 029 | `lh-page-029-{desktop,mobile}.json` | **no — bounce** |
| PAGE-032 | `/app/settings` | 037 | `lh-page-037-{desktop,mobile}.json` | **no — bounce** |
| PAGE-039 | `/app/admin-dashboard` | 038 | `lh-page-038-{desktop,mobile}.json` | **no — bounce** |

Alias IDs 003, 004, 006, 007 were used by that pass for routes I do not have files for; no canonical
row may be inferred from a missing alias. Extracted tables (`artifacts/diagnostics/`) carry the alias
number in `pageId` and the resolved route in `route`/`landed`, so a join is unambiguous.

