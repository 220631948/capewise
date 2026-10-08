<!--
FILE: docs/specifications/evidence/evidence/04-routes-ui.md
PURPOSE: Forensic evidence pack from the 2026-10-07 repository audit that underpins the docs/specifications/ suite.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: No secret patterns found; unchanged.
-->

# Evidence Pack 04 — routes-ui (routes, screens, navigation shell)

FILE: /tmp/capewise-spec/evidence/04-routes-ui.md
PURPOSE: Forensic inventory of every declared route, screen component, navigation surface, auth wrapper and state handling in the CapeWise SPA.
LAST-VERIFIED: 2026-10-06 (read-only pass; no repository file modified)

---

## 1. Scope

Covered (all read directly this pass):

- `src/App.tsx` (314 lines) — full provider tree + every `<Route>`.
- `src/layouts/AppLayout.tsx` (378), `src/layouts/PublicLayout.tsx` (158).
- `src/components/RequireAuth.tsx` (94), `src/components/TenantAuthGuard.tsx` (127).
- All 49 files under `src/pages/**` (line counts measured with `wc -l`; sum 28,704).
- Nav shell: `src/components/layout/CollapsibleSidebar.tsx` (501), `OnboardingModal.tsx` (267),
  `TenantSwitcher.tsx` (34, re-export shim), `WorkspacePanelLayout.tsx` (902, props + panel 1/4 only),
  `src/components/TenantSwitcher.tsx` (real component), `src/components/search/OmniSearchPalette.tsx`
  (1,388 — keyboard/nav surface skimmed), `OmniSearchCommandPalette.tsx` (65), `ThemeToggle.tsx` (168),
  `src/components/auth/SignOutButton.tsx` (94), `src/components/ui/Breadcrumb.tsx`, `src/components/map/rail/LeftDiscoveryRail.tsx`.
- `src/main.tsx` boot (ErrorBoundary, EnvWarningBanner, `installApiFetchInterceptor`), `src/utils/apiConfig.ts`.
- Cross-checks: `firestore.rules` (`/tenants/{tenantId}` block, role helpers), `src/lib/tenancy.ts`
  (role/permission catalog), `src/lib/firebase.ts` (`AppUserProfile`), `src/contexts/AuthContext.tsx`,
  `src/contexts/useProfile.ts`, `src/contexts/ConnectionHealthContext.tsx`, `src/hooks/*` used by pages,
  `server.ts` Express route list, `firebase.json` hosting rewrites.

Method notes:
- Route table built by reading `src/App.tsx` line by line, not from docs.
- "Linked from nav" = a `to=` / `navigate()` / `<Link>` literal found outside `App.tsx` and `CollapsibleSidebar.tsx`.
- Every page file's presence in `App.tsx` was verified programmatically (`python3` set-difference): 45 of 49
  page files are mounted as routes; the 4 that are not are `src/pages/app/map/{MapCanvasZone,MapSearchZone,MapStatusZone,MapToolsZone}.tsx`.

NOT covered (other domains): API/server internals, Firestore data model, projection/GIS correctness, component library internals beyond nav-bearing chrome.

---

## 2. Inventories

### 2.1 Complete route table (59 `<Route>` elements in `src/App.tsx`)

Legend — Wrappers: `RQ` = `RequireAuth`, `TA` = `TenantAuthGuard` (group element at App.tsx:226),
`PL` = `PublicLayout`, `AL` = `AppLayout` (lazy shell), `→` = redirect-only.
Lazy: all page modules are `React.lazy` except `LandingPage` (eager, App.tsx:69) and `PublicLayout` (eager, App.tsx:68).

| # | Path | Screen component (file) | Wrappers | Lazy | Declared |
|---|------|--------------------------|----------|------|----------|
| 1 | `/` | `src/pages/Landing.tsx` (`LandingPage`) | PL | eager (App.tsx:69) | App.tsx:207 |
| 2 | `/sign-in` | `src/pages/SignInPage.tsx` | PL | yes (:85) | :208 |
| 3 | `/signin` | — (redirect → `/sign-in`) | PL | — | :209 |
| 4 | `/sign-up` | `src/pages/SignUpPage.tsx` | PL | yes (:86) | :210 |
| 5 | `/signup` | — (redirect → `/sign-up`) | PL | — | :211 |
| 6 | `/register-tenant` | `src/pages/RegisterTenantPage.tsx` | PL | yes (:87) | :212 |
| 7 | `/sources` | `src/pages/SourcesPage.tsx` | PL | yes (:88) | :213 |
| 8 | `/sources/:sourceId` | `src/pages/SourceDetailPage.tsx` | PL | yes (:89) | :214 |
| 9 | `/auth/onboard` | `src/pages/auth/OnboardPage.tsx` | RQ only (outside AL) | yes (:90) | :218 |
| 10 | `/app` | shell only | AL | yes (:84) | :221 |
| 11 | `/app` (index) | `IndexRedirect` (inline, App.tsx:152-161) | AL | n/a | :222 |
| 12 | `/app/map` | `src/pages/app/MapPage.tsx` (7,183 lines) | AL **only** (no RQ/TA) | yes (:93) | :223 |
| 13 | `/app/dashboard` | `app/DashboardPage.tsx` | AL+TA+RQ | yes (:92) | :227 |
| 14 | `/app/planning` | `app/PlanningPage.tsx` (1,222) | AL+TA+RQ | yes (:119) | :228 |
| 15 | `/app/admin-dashboard` | `app/SuperAdminDashboard.tsx` | AL+TA+RQ | yes (:122) | :231 |
| 16 | `/app/admin-tenants` | `app/TenantsPage.tsx` | AL+TA+RQ | yes (:123) | :232 |
| 17 | `/app/admin-users` | `app/SuperAdminUsersPage.tsx` | AL+TA+RQ | yes (:124) | :233 |
| 18 | `/app/admin-roles` | `app/SuperAdminRolesPage.tsx` | AL+TA+RQ | yes (:125) | :234 |
| 19 | `/app/admin-impersonation-logs` | `app/ImpersonationLogsPage.tsx` | AL+TA+RQ | yes (:126) | :235 |
| 20 | `/app/tenant-dashboard` | `app/TenantDashboard.tsx` | AL+TA+RQ | yes (:127) | :238 |
| 21 | `/app/map3d` | `app/Map3DPage.tsx` | AL+TA+RQ + **extra nested Suspense** (:241-247) | yes (:100) | :239-249 |
| 22 | `/app/projects` | `app/ProjectsPage.tsx` | AL+TA+RQ | yes (:94) | :251 |
| 23 | `/app/projects/:projectId` | `app/ProjectDetailPage.tsx` | AL+TA+RQ | yes (:101) | :252 |
| 24 | `/app/tasks` | `app/TasksPage.tsx` | AL+TA+RQ | yes (:115) | :253 |
| 25 | `/app/team` | `app/TenantUsersPage.tsx` | AL+TA+RQ | yes (:107) | :254 |
| 26 | `/app/team/invite` | `app/TenantAddUserPage.tsx` | AL+TA+RQ | yes (:108) | :255 |
| 27 | `/app/team/:uid/edit` | `app/TenantUserRolePage.tsx` | AL+TA+RQ | yes (:109) | :256 |
| 28 | `/app/roles` | `app/TenantRolesPage.tsx` | AL+TA+RQ | yes (:110) | :257 |
| 29 | `/app/roles/new` | `app/TenantRoleEditPage.tsx` | AL+TA+RQ | yes (:111) | :258 |
| 30 | `/app/roles/:roleId/edit` | `app/TenantRoleEditPage.tsx` (same component) | AL+TA+RQ | yes | :259 |
| 31 | `/app/permissions` | `app/TenantPermissionsPage.tsx` | AL+TA+RQ | yes (:112) | :260 |
| 32 | `/app/settings` | `app/TenantSettingsPage.tsx` (1,042) | AL+TA+RQ | yes (:113) | :261 |
| 33 | `/app/drawings` | `app/DrawingsPage.tsx` | AL+TA+RQ | yes (:98) | :262 |
| 34 | `/app/annotations` | `app/AnnotationsPage.tsx` | AL+TA+RQ | yes (:99) | :263 |
| 35 | `/app/bookmarks` | `app/BookmarksPage.tsx` | AL+TA+RQ | yes (:96) | :264 |
| 36 | `/app/watchlists` | `app/WatchlistsPage.tsx` | AL+TA+RQ | yes (:97) | :265 |
| 37 | `/app/saved-maps` | `app/SavedMapsPage.tsx` | AL+TA+RQ | yes (:95) | :266 |
| 38 | `/app/parcel/:parcelId` | `app/ParcelDetailPage.tsx` | AL+TA+RQ | yes (:102) | :267 |
| 39 | `/app/deals` | `app/DealsPage.tsx` (1,130) | AL+TA+RQ | yes (:118, **default** export) | :268 |
| 40 | `/app/areas` | `app/AreaIndexPage.tsx` | AL+TA+RQ | yes (:103) | :269 |
| 41 | `/app/areas/:areaId` | `app/AreaDetailPage.tsx` | AL+TA+RQ | yes (:104) | :270 |
| 42 | `/app/analytics` | `app/AnalyticsPage.tsx` (1,960) | AL+TA+RQ | yes (:116) | :271 |
| 43 | `/app/compare` | `app/ComparePage.tsx` | AL+TA+RQ | yes (:105) | :272 |
| 44 | `/app/verification` | `app/FeatureVerificationPage.tsx` (967) | AL+TA+RQ | yes (:117) | :273 |
| 45 | `/app/profile` | `app/ProfilePage.tsx` (626) | AL+TA+RQ | yes (:106) | :274 |
| 46 | `/app/data-status` | `app/DataStatusDashboard.tsx` | AL+TA+RQ | yes (:114) | :275 |
| 47 | `/app/feature-verification` | — (redirect → `/app/verification`) | TA only | — | :279 |
| 48 | `/app/library` | `app/LibraryPage.tsx` | AL+TA+RQ | yes (:120) | :282 |
| 49 | `/app/heritage` | `app/HeritagePage.tsx` | AL+TA+RQ | yes (:128) | :283 |
| 50 | `/app/rezoning-wizard` | `planning/RezoningWizard.tsx` | AL+TA+RQ | yes (:129) | :284 |
| 51 | `/app/planning/wizard` | `planning/RezoningWizard.tsx` (same component) | AL+TA+RQ | yes | :285 |
| 52 | `/app/workspaces` | `admin/WorkspacesPage.tsx` | AL+TA+RQ | yes (:130) | :286 |
| 53 | `/app/admin-workspaces` | `admin/WorkspacesPage.tsx` (same component) | AL+TA+RQ | yes | :287 |
| 54 | `/admin-dashboard` | — (redirect → `/app/admin-dashboard`) | — | — | :292 |
| 55 | `/admin-tenants` | — (redirect) | — | — | :293 |
| 56 | `/admin-users` | — (redirect) | — | — | :294 |
| 57 | `/admin-roles` | — (redirect) | — | — | :295 |
| 58 | `/admin-impersonation-logs` | — (redirect) | — | — | :296 |
| 59 | `*` | — (redirect → `/`) | — | — | :299 |

Distinct screen components mounted: **45**. Duplicate mounts (2 routes → 1 component):
`WorkspacesPage` (52+53), `RezoningWizard` (50+51), `TenantRoleEditPage` (29+30).
Redirect-only paths: 8 (rows 3, 5, 11, 47, 54-59 minus index) → exact: `/signin`, `/signup`,
`/app/feature-verification`, `/admin-dashboard`, `/admin-tenants`, `/admin-users`, `/admin-roles`,
`/admin-impersonation-logs`, plus the `/app` index redirect and the `*` catch-all.
Routes with **no** `TenantAuthGuard`: `/app/map` (row 12) and the `/app` index itself (row 11) — deliberate
("public-first guest map access per Decision D-01", App.tsx:56 header note).

### 2.2 Redirect / dedup inventory ("hide-not-delete")

| From | To | Line | Notes |
|---|---|---|---|
| `/signin` | `/sign-in` | App.tsx:209 | URL-resilience alias, header note App.tsx:57 |
| `/signup` | `/sign-up` | App.tsx:211 | " |
| `/app/feature-verification` | `../verification` (→ `/app/verification`) | App.tsx:279 | TRACK Coherence R1; `Navigate` sits **inside** the TA group so TA still runs first |
| `/admin-dashboard` | `/app/admin-dashboard` | App.tsx:292 | root alias; not inside AL, so no shell chrome on the redirect hop |
| `/admin-tenants` | `/app/admin-tenants` | App.tsx:293 | " |
| `/admin-users` | `/app/admin-users` | App.tsx:294 | " |
| `/admin-roles` | `/app/admin-roles` | App.tsx:295 | " |
| `/admin-impersonation-logs` | `/app/admin-impersonation-logs` | App.tsx:296 | " |
| `*` (catch-all) | `/` | App.tsx:299 | **also swallows every mistyped `/app/*` path** and sends the user to the public landing |
| `/app` index, role: super_admin + browseMode `admin` | `admin-dashboard` | App.tsx:154-156 | relative `Navigate` |
| `/app` index, role: tenant_admin + browseMode `admin` | `tenant-dashboard` | App.tsx:157-159 | " |
| `/app` index, everyone else | `map` | App.tsx:160 | default |

### 2.3 Sidebar navigation — literal item list (`src/components/layout/CollapsibleSidebar.tsx`)

Group A — **Super Admin Suite** (rendered only when `isSuperAdmin && browseMode === 'admin'`, :136):

| Route | Icon | Label | public | roles | Line |
|---|---|---|---|---|---|
| `/app/admin-dashboard` | LayoutGrid | SuperAdmin Dashboard | false | — | :142 |
| `/app/admin-tenants` | Building2 | Tenants Directory | false | — | :143 |
| `/app/admin-users` | Users | All Platform Users | false | — | :144 |
| `/app/admin-roles` | Shield | Security & Roles | false | — | :145 |
| `/app/admin-impersonation-logs` | Database | Impersonation Logs | false | — | :146 |

Group B — **Tenant Admin Suite** (`isTenantAdmin && browseMode === 'admin'`, :150):

| Route | Icon | Label | public | Line |
|---|---|---|---|---|
| `/app/tenant-dashboard` | LayoutGrid | Tenant Dashboard | false | :156 |
| `/app/team` | Users | Organization Team | false | :157 |
| `/app/roles` | Shield | Roles & Security | false | :158 |
| `/app/permissions` | Lock | Permissions Catalog | false | :159 |
| `/app/settings` | LayoutGrid | Org Settings | false | :160 |

Group C — **General / GIS browse** (else branch, :164) — three open groups + one admin-only group:

| Group | Route | Icon | Label | public | adminOnly | Line |
|---|---|---|---|---|---|---|
| spatial (open) | `/app/map` | Map | Interactive Map | true | | :170 |
| spatial | `/app/planning` | Building2 | Planning Observatory | false | | :171 |
| spatial | `/app/map3d` | Globe | 3D Explorer | true | | :172 |
| spatial | `/app/areas` | Layers | Areas & Precincts | false | | :173 |
| pipelines (collapsed by default :108) | `/app/dashboard` | LayoutDashboard | Command Center | false | | :180 |
| pipelines | `/app/deals` | FolderKanban | Deal Board | false | | :181 |
| pipelines | `/app/projects` | FolderKanban | Projects & Tasks | false | | :182 |
| pipelines | `/app/analytics` | LineChart | Market Analytics | true | | :183 |
| studio (collapsed :109) | `/app/library` | Library | Library — All Saved | false | | :190 |
| lab (collapsed :110) | `/app/data-status` | Database | Source Health | false | **yes** (:196) | :200 |
| lab | `/app/verification` | CheckSquare | Diagnostics Lab | false | yes | :201 |

Bottom utility items (always rendered, :207-210): `/sources` ("Source Catalog", Database icon, :208) and
`/app/profile` ("Profile Settings", User icon, :209).
Footer partitions: browse-mode toggle for `isAdmin` (:265-301), `TenantSwitcher` (:448), user card (:452-489),
`SignOutButton` only when `user` exists (:492-497).

Sidebar meta-facts:
- Exactly **11 distinct routes** in general mode + 5 + 5 in the two admin modes + 2 bottom items = 23 nav entries.
- `roles?: string[]` is declared in the item type (:132) but **no item ever sets it**; the access expression
  `hasAccess = item.public || isSuperAdmin || isTenantAdmin || (!item.roles) || item.roles.includes(userRole)`
  (:342) is therefore unconditionally `true` → the per-item RBAC gate is inert.
- `adminOnly` is honoured at :306 (`if (group.adminOnly && !isAdmin) return null`) — the only working nav gate.
- `isLocked = !user && !item.public` (:346) → guests see disabled `#` links with a Lock icon (:352, :388-390),
  but `public:true` items (`/app/map`, `/app/map3d`, `/app/analytics`) are clickable for guests; `/app/map3d`
  and `/app/analytics` are behind TenantAuthGuard → those clicks bounce to `/sign-in`.
- Group default expansion state is a literal object at :106-113 (`spatial/superadmin/tenantadmin: true`,
  `pipelines/studio/lab: false`).

### 2.4 Navigation surfaces outside the sidebar

| Surface | File | Entries (literal) | Reachable? |
|---|---|---|---|
| Left discovery rail (map route only) | `src/components/map/rail/LeftDiscoveryRail.tsx` | `/app/map` (:214), `/app/dashboard` (:306), `/app/planning` (:320), **`/app/appeals` (:334)**, `/app/library` (:348) + 5 in-map tool toggles (`layers :224`, `search :240`, `filters :256`, `bookmarks :272`, `projects :288`) | 4 of 5 links valid; `/app/appeals` has **no route** |
| Header search → map handoff | `src/layouts/AppLayout.tsx:258-266` | `navigate('/app/map', { state: { focusErf } })` | valid |
| Notification bell | `AppLayout.tsx:322-332` | `navigate('/app/watchlists')` | valid (nav item absent; route exists) |
| Profile avatar | `AppLayout.tsx:336-352` | `navigate('/app/profile')` | valid |
| Compare tray | `src/components/compare/CompareTray.tsx:104` | `navigate('/app/compare')`; hides itself on `/app/compare` (:54) | valid |
| Tenant switcher | `src/components/TenantSwitcher.tsx` (via layout shim) | 4 static `SYSTEM_TENANTS` + Firestore `tenants` for super admins only | valid |
| Sign out | `src/components/auth/SignOutButton.tsx:56` | `navigate('/signin')` (alias hop → `/sign-in`) | valid, 2-hop |
| Breadcrumbs | `src/components/ui/Breadcrumb.tsx` (7 exports) + `src/components/ui/index.ts:68` | **never imported by any page** | component exists, unwired |
| Command palette (deprecated) | `src/components/search/OmniSearchCommandPalette.tsx:57-63` | renders `null`, `console.warn` once | dead by design |
| Public header/footer nav | `src/layouts/PublicLayout.tsx:74-77` (desktop), `:112-127` (mobile), `:149-150` (footer) | `/app/map`, `/sources`, `/sign-in`, `/register-tenant`, footer repeat of `/app/map` + `/sources` | valid |
| Library deep links | `src/pages/app/LibraryPage.tsx:71-75` | `/app/drawings`, `/app/annotations`, `/app/bookmarks`, `/app/saved-maps`, `/app/watchlists` | valid — the only entry point for those 5 routes |
| Area dummy deep link | `src/pages/app/AreaIndexPage.tsx:97` | `/app/areas/cbd-precinct` ("Preview Area Detail Shell") | valid route, fabricated id |
| Parcel → new project | `src/pages/app/ParcelDetailPage.tsx:376` | `navigate('/app/projects/new')` | **resolves to `projects/:projectId` with projectId `"new"` → "Project not found"** |
| Deals/Drawings/Annotations/Watchlists → map | `DealsPage.tsx:475`, `DrawingsPage.tsx:92`, `AnnotationsPage.tsx:87`, `WatchlistsPage.tsx:76` | `navigate('/app/map', {state:{focusErf/focusDrawing/focusAnnotation/queryErfNumber}})` | valid |

### 2.5 Header / shell controls (AppLayout)

Order and line cites: skip-link (:147-152) → `OnboardingModal` (:155) → desktop `CollapsibleSidebar`,
**suppressed on any `/map`-containing path** (:158-164) → mobile drawer with backdrop (:167-207) → offline strip (:213-218)
→ `ImpersonationBanner` (:220) → profile-error re-sync banner (:223-236) → `<header>` (:239-354) containing
mobile menu button (:248-254), `OmniSearchPalette` (:257-267), a permanently-hidden brand span (:269-271,
`className="hidden sm:hidden …"`), gateway-reping pill with hardcoded `EPSG:4326` text (:277-287), connectivity
badge (:290-315), `ThemeToggle` (:318), bell (:321-332), avatar (:335-352) → `<main id="main-content" role="main">`
(:357) with its own `<Suspense>` around `<Outlet/>` (:359-368) → `CompareTray` (:372).

State surfaces present in the shell: auth-not-ready full-screen spinner (:112-124), offline strip (:213),
impersonation banner (:220), profile/tenancy error banner with manual "Re-sync Session" (:223-236),
route-level Suspense fallbacks (3 different: App.tsx:132-139 `LoadingFallback`, AppLayout.tsx:359-366,
App.tsx:241-245 for map3d), global `ErrorBoundary` in `src/main.tsx:92-139` (wraps `<App/>` at :189-193).

### 2.6 `src/pages/planning/RezoningWizard.tsx` — step inventory

| Step | Label (stepper :181-185) | Rendered block | Actor | Action surface | Persistence |
|---|---|---|---|---|---|
| 1 | Cadastre & Baseline | :206-287 | any authenticated tenant member | Erf lookup `handleErfLookup` (:104-125) → `searchCCTParcels` (:106); fields erf/suburb/extent/current zoning | none |
| 2 | Proposed Rights | :288-358 | " | proposed zoning, coverage %, height, FAR, setbacks; departures computed :100-102 | none |
| 3 | Departure Analysis | :359-424 | " | read-only gap analysis vs `calculateStatutoryBulk` (:90-97) | none |
| 4 | SPLUMA Principles | :425-455 | " | 5 free-text principle fields (`splumaAlignment` :51-57) | none |
| 5 | AI Motivation Draft | :456-~500 | " | `handleGenerateAiMotivation` (:127-161) | none |
| 6 | "Departure Schedule Export & Review" | **does not exist** | — | Final button (last step 5) = "Complete & Export Summary" (:521-527) which only fires a toast (:524) | **none** |

- Stepper array literal has 5 entries (:180-205); navigation clamps to `Math.min(5, …)` (:511-519) and body copy
  says "Guided 5-step departure evaluation" (:174) while the FILE header advertises 6 steps (:11-16).
- Seed state is a hardcoded example (Erf 2415, Claremont, SR1→GR2, :69-88).
- Dual-mounted: `/app/rezoning-wizard` (App.tsx:284) and `/app/planning/wizard` (:285); no nav entry anywhere.
- Exported symbols: `WizardState` (:39-59), `REZONING_STATUTORY_DISCLAIMER` (:61-62), `RezoningWizard` (:64).

### 2.7 `src/pages/admin/WorkspacesPage.tsx` — inventory

| Element | Line | Reality |
|---|---|---|
| `WorkspaceRecord` interface (id/name/tier/seatCount/maxSeats/adminEmail/createdAt/status) | :41-50 | local, not shared |
| 3 seeded demo workspaces (`cct-spatial-planning`, `apex-property-group`, `table-bay-valuers`) | :57-88 | rendered immediately, also used as silent fallback |
| `isSuperAdmin` taken from `useAuth()` | :53 | **`useAuth().isSuperAdmin` is a function** (`AuthContext.tsx:83`, impl :381) |
| `role`/`isTenantAdmin` derived from `useProfile().profile?.role` | :96-97 | `tenant_admin` only; ignores `super_admin` |
| `canAdminister = isSuperAdmin \|\| isTenantAdmin` | :98 | always truthy (function object) → **guard at :180-195 is dead code** |
| Firestore read `collection(db,'tenants')` via `getDocs` | :103 | empty or error → keep seeded demo (:104-122) |
| Seat write `updateDoc(doc(db,'tenants',id), {maxSeats, updatedAt})` | :145-148 | server rules allow only tenant_admin/super_admin (`firestore.rules:242`) |
| Write-failure path | :159-168 | optimistic local update + toast "Seat Allocation Saved (Local)" → user believes it persisted |
| Metric cards (Total Workspaces / Active Seats / Total Capacity) | :215-245 | computed from the (possibly demo) array |
| Status column | :307-311 | renders literal "Active" for every row; `ws.status` never read |
| Seat dialog | :331-375 | hand-rolled fixed overlay, no `role="dialog"`, no focus trap, no Escape handling |
| Loading state | — | **none** (seeded data paints first, no skeleton) |
| Search box | :249-258 | client-side filter over name + adminEmail (:174-178) |
| Routes mounted | App.tsx:286 (`/app/workspaces`), :287 (`/app/admin-workspaces`) | duplicate mount; zero nav links |

---

### 2.8 Per-screen detail table (45 mounted screens)

Actor key: `anon` = unauthenticated, `std` = standard_user/tenant member, `ta` = tenant_admin, `sa` = super_admin.

| Route | Purpose | Actor reaching it (client-side) | Wrappers | Primary user actions | Data read | Data write | Loading | Empty | Error | Permission-denied |
|---|---|---|---|---|---|---|---|---|---|---|
| `/` | Marketing landing (hero, live MVP GIS card, personas, pricing) | anon, all | PL | CTA → `/app/map`, `/sources`, `/sign-in`, `/register-tenant` | none (`src/pages/Landing.tsx:49-51` imports only HeroSection + SectionDivider; sections lazy) | none | section-level Suspense | none | none | n/a |
| `/sign-in` | Email/password + Google + forgot-password | anon (already-signed users get `navigate(from)` :120) | PL+lazy | submit, Google, reset dialog | none | `firebase/auth` (:145,:165,:180) | `isLoading`/`isGoogleLoading` disable (:280) | n/a | credential alert + diagnostics panel (:90-95) | n/a |
| `/sign-up` | Account creation + tenant choice + GPU check | anon | PL+lazy | email/Google signup | `useAuth` | firebase auth | `disabled` (:206,:225) | n/a | inline error (:17 error refs) | n/a |
| `/register-tenant` | Public org provisioning | anon | PL+lazy | submit | `POST /api/register-tenant` (:80) | server-side tenant+claims+token | `isSubmitting` (:196) | n/a | `error` state (:60) | n/a |
| `/sources` | Public data catalog | anon | PL+lazy | search (300 ms debounce :76-80), open detail, jump to map (:209,:436) | `useSourceCatalog` → Firestore `source_catalog` w/ local `VERIFIED_SOURCES` seed (`hooks/useSourceCatalog.ts:291-305`) | none | `SkeletonBlock` x3 (:104-110) | local `EmptyState` (:55-68) | console-only fallback to seed | n/a |
| `/sources/:sourceId` | Single source metadata | anon | PL+lazy | back to catalog, external doc link | `getSourceById` sync lookup (:50, hook :312) | none | text "Loading source metadata…" (:52) | "Source not found" screen (:55-64) | same screen | n/a |
| `/auth/onboard` | Invite detection → tenant setup → custom-token sign-in | any authenticated (`RQ` only) | RQ | create/join workspace, redeem invite, issue claims | `GET /api/invite/validate` (:360), `POST /api/workspaces` (:275), `POST /api/onboard` (:420,:507), `signInWithCustomToken` (:442,:534) | same | `WorkspaceListSkeleton` (:129), 3 Skeleton refs | 401/403 screens (:680,:844,:875,:1246) | 107 error refs, `simulatedError` branches (:790-880) | "Access Denied (403)" (:680) |
| `/app` index | role redirect | all | AL | none | `useProfile` | none | inherits shell spinner | n/a | n/a | n/a |
| `/app/map` | Primary GIS workbench (MapLibre, layers, tools, AI rails) | **anon allowed** | AL only | ~everything map: draw/buffer/measure/intersect, save map, bookmark, compare, agent, exports (16 toasts) | 25+ hooks/services (`MapPage.tsx:229-403`), `/api/gisAgent` (:3471), vector tiles `/api/tiles/...` (:4855,:5049) | via hooks (throw when signed out, e.g. `useSavedMaps.ts:151`) | deferred canvas mount (:575-579,:4471), Suspense for 15 lazy drawers (:284-300) | WebGL fallback (:4448-4451) | 117 error refs | sa-in-admin-mode barrier (:3598-3640) |
| `/app/dashboard` | Command Center (TriPanelDashboard) | std+ | AL+TA+RQ | quick project create → `/app/projects/:id` (:61) | `useProjects` | `createProject` | 6 Skeleton refs (:69-79) | none explicit | `ErrorState` (:82-88) | none |
| `/app/planning` | Planning Intelligence, 11 studios | std+ | AL+TA+RQ | weight tuning, infra simulate, upvote/verify observation, report generate/cancel, print (:1135) | 10 `services/planning/*` (+`/api/planning/*` under the hood), `CADASTRE_PARCELS_STORE` (:186-190) | via services | `isLoadingStudios` (:182) | handled in-tab | `studiosError` (:183,:240) | none |
| `/app/admin-dashboard` | Global platform diagnostics | **page not gated**; data fetch gated `if (!isSuperAdmin) return` (:75) | AL+TA+RQ | create tenant account, soft-delete, mismatch panel | Firestore `diagnostics` (:77) | via `CreateUserModal` | `loading` (:72) | logs empty | 3 fabricated fallback log rows (:87-92) | none rendered |
| `/app/admin-tenants` | Tenant CRUD | fetch gated (:82); **`loading` starts `true` (:61) and is never cleared for non-SAs → infinite spinner** | AL+TA+RQ | create/edit/delete tenant dialogs | Firestore `tenants` | `addDoc`/`updateDoc`/`deleteDoc` | :278 | n/a | 3 fabricated fallback tenants (:94-98) | none rendered |
| `/app/admin-users` | User directory + impersonation + RBAC sync | denied screen at :77 | AL+TA+RQ | impersonate, sync roles, mismatch report | Firestore `user_profiles`, `/api/admin/user-mismatch-report` (:97), `/api/admin/sync-user-roles` (:120,:153) | same | :68 loading | n/a | 13 error refs | explicit (:77) |
| `/app/admin-roles` | Static role matrix reference | std+ (no gate) | AL+TA+RQ | read only | none | none | none | none | none | none |
| `/app/admin-impersonation-logs` | Impersonation audit | fetch gated `!isSuperAdmin()` → `setLoading(false)` (:55-58) | AL+TA+RQ | search, refresh | Firestore `impersonation_logs` (:61) | none | :50 | empty list | 2 fabricated fallback rows (:70-73) incl. a raw personal Gmail in source | silent empty |
| `/app/tenant-dashboard` | Tenant org summary + team + audit | **no gate** | AL+TA+RQ | impersonate, create user, audit trail | Firestore `user_profiles` by `tenantId` (:82-83) | via `CreateUserModal` | :72 | n/a | toast on failure (:98-102) | none |
| `/app/map3d` | Google Maps photoreal 3D | std+ ; **sa blocked** (:124) | AL+TA+RQ+nested Suspense | viewpoint presets, zoom/rotate, hybrid/satellite, fullscreen | Google Maps JS (key `VITE_GOOGLE_MAPS_PLATFORM_KEY`) | none | WebGL2 gate (:118) | n/a | `handleMapsFailure` (:165) | sa barrier screen (:124-155) |
| `/app/projects` | Project list + create | std+ | AL+TA+RQ | create, search, open | `useProjects` | `createProject` | :48 | none explicit | `ErrorState` (:70-75) | none |
| `/app/projects/:projectId` | Project workbench (4 tabs) | std+ | AL+TA+RQ | add evidence, upload image, delete project, switch tab | `useProjects`,`useBookmarks`,`useDrawings`,`useAnnotations`,`useProjectEvidence`,`useStorage` (:92-97) | evidence/upload/delete | Skeleton (:190-199) | "Project not found" (:200-207) | 1 error ref | none |
| `/app/tasks` | Tasks + subtasks, dnd-kit | std+ | AL+TA+RQ | create/edit/delete/reorder/subtasks | `useTasks` → Firestore `tasks` | same | :365 `isLoading` | empty branch (:630) | 0 explicit error refs | none |
| `/app/team` | Tenant member directory | std+ (actions gated by `canManage` :88) | AL+TA+RQ | impersonate, remove member, search | `getTenant`,`getTenantUsers` (tenancy lib) | `removeMemberFromTenant` | :80 | n/a | 2 error refs | buttons hidden for owner/admin check (:286) |
| `/app/team/invite` | Invite member | form works, submit blocked unless `profile.role` ∈ {`owner`,`admin`} (:73) | AL+TA+RQ | email + role → `addMemberToTenant` | `getTenantRoles` | same | :3 loading | n/a | inline `setError` | inline error text only |
| `/app/team/:uid/edit` | Edit one member's role | same owner/admin gate (:97) | AL+TA+RQ | role select + CRUD perms | `getTenantRoles`, target user | `updateMemberRole` | :2 | n/a | 13 error refs | inline |
| `/app/roles` | Role list | std+; `canManage` (:54) | AL+TA+RQ | create, delete custom role | `getTenantRoles`,`getTenantUsers` | `deleteTenantRole` | :3 | n/a | 1 error ref | buttons hidden |
| `/app/roles/new` | Create role | owner-only guard (:136) | AL+TA+RQ | 24 permission toggles | local `AVAILABLE_PERMISSIONS` (:59) | `createTenantRole` | :4 | n/a | 14 error refs | inline |
| `/app/roles/:roleId/edit` | Edit role | same component | same | same + system-role read-only | same | `updateTenantRole` | same | same | same | same |
| `/app/permissions` | Static permission catalog (8 entries, 3 groups) | std+ | AL+TA+RQ | read only | none | none | none | none | none | none |
| `/app/settings` | Org settings, 5 tabs | **no gate** | AL+TA+RQ | save org fields, security toggles, privacy, create/revoke API key, logo upload | `getTenant` | `updateTenant` (:175) | :3 | n/a | 11 error refs | none |
| `/app/drawings` | Drawing manager, dnd-kit | std+ | AL+TA+RQ | search, edit dialog, reorder, delete, view on map | `useDrawings`,`useProjects` | reorder/save | Skeleton (:120) | `EmptyState` x3 (:165) | 0 error refs | none |
| `/app/annotations` | Notes manager | std+ | AL+TA+RQ | search, filter, edit, delete, view on map | `useAnnotations`,`useProjects` | update/delete | :90 | `EmptyState` x3 (:153) | 0 | none |
| `/app/bookmarks` | Bookmark cards | std+ | AL+TA+RQ | search, compare, upgrade to live parcel, open project | `useBookmarks`, `getLiveErfRecord` (per-card effect :55-69) | update/delete | :2 | n/a | `ErrorState` (:144) | none |
| `/app/watchlists` | Watchlists + match logs | std+ | AL+TA+RQ | create, delete, mark-read + jump to map | `useWatchlists` | `createWatchlist`,`deleteWatchlist`,`markMatchLogRead` | :79 spinner | none explicit | 0 error refs | none |
| `/app/saved-maps` | Saved map gallery | std+ | AL+TA+RQ | search, compare, view, delete (ConfirmDialog) | `useSavedMaps`, `useCompareState` | delete | :2 | `EmptyState` x3 (:125) | `ErrorState` (:81) | none |
| `/app/parcel/:parcelId` | Parcel dossier, 9 tabs | std+ | AL+TA+RQ | compare, bookmark, print PDF, jump to map/area/project | `getLiveErfRecordById` (:103,:120), `useMarketSegments`,`usePriceForecast`,`usePropertyRisk`, `valuationService` | bookmark via dialog | 7 Skeleton refs | n/a | `ErrorState` (:306) + 2 messages (:108,:113,:124) | none |
| `/app/deals` | 10-stage CRM Kanban + grid | std+ (`useAuth`) | AL+TA+RQ | stage next/prev/direct, batch advance, locate on map, CSV/JSON/GeoJSON export, select-all | `useDeals` (Firestore `deals`), `SpatialComputationService`, `cadastreExportService` | deal CRUD + stage | :2 | demo-fixtures banner (:616-619) | 13 error refs | none |
| `/app/areas` | Areas index | std+ | AL+TA+RQ | none functional — disabled Filters (:81), 2 links to map/detail | **none** | none | none | explicit "No area datasets connected yet." (:88) | none | none |
| `/app/areas/:areaId` | Area detail, 7 tabs | std+ | AL+TA+RQ | compare, bookmark; "Link to Project" button has **no onClick** (:114-117) | `useCompareState`, `EnvironmentalSummaryCard` (env tab only) | bookmark | none | 5 static placeholder tabs | none | none |
| `/app/analytics` | Market analytics + BQ/Python sandbox | std+ | AL+TA+RQ | region select, AI insight, run BQ query, dry-run python, export | static `REGIONAL_MARKET_DATA`, `geminiService`, `/api/analytics/bigquery` (:910) | none | 11 Skeleton refs | n/a | 12 error refs | none |
| `/app/compare` | Side-by-side ≤4 items + scoring | std+ | AL+TA+RQ | clear, remove, export CSV (:146-158), weights, jump to map | `useCompareState`,`useProjects` | none | none | `EmptyState` x3 (:217) | none | none |
| `/app/verification` | Diagnostics Lab assertions | std+ (sidebar hides for non-admins only) | AL+TA+RQ | run RBAC/tenant-isolation/OSINT/analytics checks, compile role mask | Firestore `drawings` (:178), `/api/gemini` (:262) | writes to `auditLogs` per lab step | :153 checklist `pending` | n/a | 7 error refs | none |
| `/app/profile` | Identity, avatar, map prefs, notifications, theme, sign out | std+ | AL+TA+RQ | edit name, upload avatar, save prefs, save notifs, logout (:618) | `useProfile`,`useLayerPreferences`,`useSourceCatalog`,`useTheme` | firebase auth updateProfile (:135,:164), `users/{uid}` (:166), `user_profiles` | no `isLoading`; `isSaving` | none | 20 error refs | none |
| `/app/data-status` | Source health manifest | std+ (lab-gated in nav only) | AL+TA+RQ | recompute tiles (:257-277) | **static `SOURCES` array of 9** (:45-145), `POST /api/recompute-tiles` (:259) | tiles job | none | none | 14 refs (strings) | none |
| `/app/library` | Unified saved-items view (5 tabs, `?tab=`) | std+ | AL+TA+RQ | tab switch, search, deep link to 5 routes | 5 hooks (:95-99) | none (read-only by design :42) | `isLoading` OR of 5 (:113) | per-tab counts | **hook `error` never surfaced** | none |
| `/app/heritage` | NHRA/HPOZ screener | std+ | AL+TA+RQ | submit erf → screen | `searchCCTParcels` (:91) — **broken call shape** | none | `loading` (:61) | shows seeded Bo-Kaap result before any search (:63-82) | 0 error refs | none |
| `/app/rezoning-wizard` (+`/app/planning/wizard`) | 5-step statutory wizard | std+ | AL+TA+RQ | 5-step stepper, erf lookup, AI draft, "Complete & Export Summary" | `ZoningEnvelopeMassingService.calculateStatutoryBulk` (:90-97), `searchCCTParcels` (:106) | none | `loading` (:67) | n/a | none | none |
| `/app/workspaces` (+`/app/admin-workspaces`) | Workspace/seat governance | effectively all authenticated (dead guard) | AL+TA+RQ | search, allocate seats | Firestore `tenants` (:103) | `updateDoc(tenant)` (:145) | **none** | none (seeded) | silent catch → demo (:120-122) | dead "Restricted" screen (:180-195) |

---

## 3. Facts (each verified against the cited line)

Routing / shell
1. FACT src/App.tsx:204-300 — 59 `<Route>` elements declared; 45 distinct page components mounted.
2. FACT src/App.tsx:68-69 — `PublicLayout` and `LandingPage` are the only statically imported route modules.
3. FACT src/App.tsx:84-130 — all 45 route screens are `React.lazy`; `/app/deals` (:118) is the only import that relies on a `default` export (`src/pages/app/DealsPage.tsx:236`), `/app/map3d` (:100) defensively resolves `m.default || m.Map3DPage` (both exist: `Map3DPage.tsx:116`, `:474`).
4. FACT src/App.tsx:203 — one root `<Suspense fallback={<LoadingFallback/>}>` wraps all routes; `LoadingFallback` defined :132-139.
5. FACT src/App.tsx:218 — `/auth/onboard` sits **outside** `AppLayout`, wrapped only by `RequireAuth`.
6. FACT src/App.tsx:226 — `TenantAuthGuard` wraps an `<Outlet/>` element route; every `/app/*` route except `index` and `map` is inside it.
7. FACT src/App.tsx:223 — `/app/map` has neither `RequireAuth` nor `TenantAuthGuard`.
8. FACT src/App.tsx:152-161 — `IndexRedirect` branches on `isSuperAdmin`/`isTenantAdmin` + `browseMode === 'admin'`, else `/app/map`.
9. FACT src/App.tsx:163 — `GOOGLE_MAPS_API_KEY` is read but **never referenced again** in the file (grep count = 1).
10. FACT src/App.tsx:299 — catch-all sends unknown paths to `/` (public landing), not to `/app` or a 404 screen.
11. FACT src/App.tsx:173 — diagnostics + Firestore diagnostics bootstrap only when `window.location.pathname.startsWith('/app')`.
12. FACT src/App.tsx:191-312 — provider nesting order: MotionConfig > Auth > Profile > Workspace > ConnectionHealth > Compare > Environmental > Impersonation > Theme > OverlayRegistry > Toaster > BrowserRouter.
13. FACT src/main.tsx:58 — `installApiFetchInterceptor()` runs before render, so relative `fetch('/api/...')` calls from pages are rewritten to `VITE_API_BASE_URL` in production (`src/utils/apiConfig.ts:81-110`).
14. FACT src/main.tsx:92-139 + :189-193 — one global `ErrorBoundary` wraps `<App/>`; it renders a red reload screen with `<details>` stack, with a dedicated "Failed to fetch dynamically imported module" chunk-error variant (:117-120).
15. FACT src/main.tsx:153 — `EnvWarningBanner` (missing Google Maps key) is defined but never rendered anywhere in the file; `rootInstance.render` (:189) mounts only `ErrorBoundary > App`.
16. FACT src/App.tsx:11,17,32 vs :163 — the file header claims App wires the Google Maps `APIProvider`; the actual `APIProvider` mount is `src/components/map/CoreMapViewer.tsx:80`.

Auth wrappers
17. FACT src/components/RequireAuth.tsx:67-85 — shows a `role="status"` Skeleton while `loading || !isAuthReady`.
18. FACT src/components/RequireAuth.tsx:87-91 — unauthenticated → `Navigate to="/sign-in"` with `state={{from: location}}`.
19. FACT src/components/RequireAuth.tsx:93 — renders children only; performs **no** role or tenant check.
20. FACT src/components/TenantAuthGuard.tsx:70-93 — dual-loading spinner ("Verifying GIS Credentials").
21. FACT src/components/TenantAuthGuard.tsx:101-111 — dev-only localStorage escape hatch `capewise_force_bypass_errors` bypasses tenancy, and `isSuperAdmin` (boolean, from `useProfile`) bypasses it entirely.
22. FACT src/components/TenantAuthGuard.tsx:115-124 — tenancy resolved from `profile?.tenantId || claims?.tenantId`; missing → `/auth/onboard`, with a loop guard on the onboard path itself.
23. FACT src/components/TenantAuthGuard.tsx:110 + App.tsx:226 — because `TA` short-circuits for super admins, `/app/admin-*` pages cannot rely on it as an RBAC check; only 4 of 9 admin screens self-gate (see §5).
24. FACT src/contexts/AuthContext.tsx:83 and :381 — `useAuth().isSuperAdmin` is a **function**; src/contexts/useProfile.ts:83,182 — `useProfile().isSuperAdmin` is a **boolean**. Both are used across pages (see Risks).
25. FACT src/contexts/useProfile.ts:182-184 — canonical flags: `super_admin` = role `super_admin` OR admin email; `tenant_admin` = role equality; `isAdmin` = OR of the two.
26. FACT src/contexts/useProfile.ts:218 — `resolvedBrowseMode` forces `'general'` for non-admins, so `browseMode` cannot leak an admin nav to standard users.

Navigation shell
27. FACT src/layouts/AppLayout.tsx:140 — `isMapRoute = pathname.includes('/map') || pathname.includes('/map3d')`; :158-164 — the desktop sidebar is not rendered on any map route.
28. FACT src/components/layout/WorkspacePanelLayout.tsx:253,284,741 — `sidebarContent` prop is declared, destructured and rendered, but `src/pages/app/MapPage.tsx:3646` never passes it (grep for `sidebarContent` returns only the layout file) → no sidebar on `/app/map` desktop.
29. FACT src/layouts/AppLayout.tsx:167-207 — mobile drawer is the only sidebar path on map routes (`md:hidden`, spring slide, backdrop, close button with aria-label).
30. FACT src/layouts/AppLayout.tsx:269-271 — brand span uses `className="hidden sm:hidden …"`, so it is permanently hidden at every breakpoint.
31. FACT src/layouts/AppLayout.tsx:108-110 + src/contexts/ConnectionHealthContext.tsx:55-101 — `isAnyChecking` tests `status === 'checking'`, but nothing in the provider ever assigns `'checking'` (all assignments are `operational|degraded|offline`, lines :138,145,178,190,198,208,216) → the "Syncing Gateways…"/sky-dot branch (AppLayout:134-136) is unreachable.
32. FACT src/layouts/AppLayout.tsx:286 — the "EPSG:4326" pill text is a hardcoded literal, not derived from any state.
33. FACT src/layouts/AppLayout.tsx:322-332 — the notification bell is a `navigate('/app/watchlists')`, not a popover; badge dot driven by `useNotifications().unreadCount` (src/hooks/useNotifications.ts:45-68, onSnapshot over `match_logs`).
34. FACT src/layouts/AppLayout.tsx:336-352 — the header "profile menu" is a single button to `/app/profile`; there is no dropdown menu.
35. FACT src/layouts/AppLayout.tsx:318 — `ThemeToggle` is the only theme control in the shell; src/components/ThemeToggle.tsx:84 (button variant toggles light/dark), :97-130 (segmented variant incl. `system`).
36. FACT src/layouts/AppLayout.tsx:372 — `CompareTray` is mounted inside `<main>`, i.e. globally across `/app/*`.
37. FACT src/layouts/AppLayout.tsx:223-236 — profile/tenancy error banner is rendered whenever `useProfile().error` is set, with a `window.location.reload()` "Re-sync Session" action and quote-stripped message.
38. FACT src/components/layout/CollapsibleSidebar.tsx:132,342 — `roles?: string[]` is declared but never set by any of the 23 nav entries; `hasAccess` therefore always evaluates true and the per-item role filter is inert.
39. FACT src/components/layout/CollapsibleSidebar.tsx:196,306 — `adminOnly: true` on the `lab` group is the only working nav restriction; `/app/data-status` and `/app/verification` remain routable for standard users (:200-201 comments confirm "preserved routes", "direct URL only").
40. FACT src/components/layout/CollapsibleSidebar.tsx:44 (header) vs :180-183 — CHANGE NOTES claim `/app/compare` was added to the Pipelines group; no `/app/compare` entry exists in the file (only the comment mentions it).
41. FACT src/components/layout/CollapsibleSidebar.tsx:346,352,388-390 — signed-out users get disabled `to='#'` links with a Lock icon for `public:false` items.
42. FACT src/components/layout/CollapsibleSidebar.tsx:492-497 — `SignOutButton` renders only when `user` exists.
43. FACT src/components/auth/SignOutButton.tsx:55-56 — logout then `navigate('/signin')` (alias → `/sign-in`).
44. FACT src/components/layout/TenantSwitcher.tsx:34 — pure re-export shim; implementation `src/components/TenantSwitcher.tsx`.
45. FACT src/components/TenantSwitcher.tsx:72-76 — 4 hardcoded `SYSTEM_TENANTS`; the Firestore `tenants` registry is fetched only `if (user && isSuperAdmin)` (:118).
46. FACT src/components/ui/Breadcrumb.tsx:94 + src/components/ui/index.ts:68 — 7 breadcrumb primitives exported from the UI barrel but imported by **zero** files (repo-wide grep for `Breadcrumb` matches only the component and the barrel line).
47. FACT src/pages/app/ParcelDetailPage.tsx:213-217 and src/pages/app/AreaDetailPage.tsx:91-94 — breadcrumbs are hand-rolled with `Link` + `ChevronRight` instead of the primitives.
48. FACT src/components/search/OmniSearchPalette.tsx:205-210 — the Cmd/Ctrl+K listener lives in `OmniSearchPalette` (mounted eagerly at AppLayout.tsx:258-267).
49. FACT src/components/search/OmniSearchCommandPalette.tsx:57-63 — deprecated stub returning `null` with a one-time `console.warn`; no file imports it (grep shows only a mention in `OmniSearchPalette.tsx:8`).
50. FACT src/layouts/PublicLayout.tsx:112-127 — a separate `md:hidden` mobile nav mirrors desktop links (ADD-ONLY duplication, same destinations).
51. FACT src/layouts/PublicLayout.tsx:79-107 — CTAs switch on `user`: authenticated sees "Workbench" + "Sign Out"; anonymous sees "Sign In" + "Get Started".
52. FACT src/layouts/PublicLayout.tsx:152 — footer renders a static `100% Online` claim with no health source.

Screens
53. FACT src/pages/app/AreaIndexPage.tsx:41-45 — imports no data layer; :71-75 self-declares "DEMO — area datasets not yet connected"; :81 Filters button `disabled`; :97 deep-links a fabricated `cbd-precinct` id.
54. FACT src/pages/app/AreaDetailPage.tsx:75-83 — 7 tabs; :145-149 DEMO banner; overview/infrastructure values render the literal string "Not available from source" (:164,:168,:172,:211-225); planning/market/projects tabs are static copy (:177-191,:239-247); only `env` (:194-198) and the compare/bookmark actions are live; the provenance tab renders a hardcoded `sourceId: "missing"` card (:249-263); "Link to Project" (:114-117) has no `onClick`.
55. FACT src/pages/app/DataStatusDashboard.tsx:45-145 — 9-entry static `SOURCES` manifest with `new Date()` timestamps recomputed per render; :167-169 "Run Validations" button has **no onClick**; :257-277 the only live call posts `/api/recompute-tiles` with a hardcoded `tenantId: 'tenant_companyA'`.
56. FACT src/pages/app/SuperAdminDashboard.tsx:63-68,136-139 — `setStats` is declared but never called (grep: single occurrence at the declaration) → the 4 headline KPIs (4 tenants / 28 users / 412 "active meters" / 98.4% uptime) are static literals.
57. FACT src/pages/app/SuperAdminDashboard.tsx:75 — the super-admin check guards only the log fetch, not the render; :87-92 supplies 3 fabricated fallback log rows.
58. FACT src/pages/app/TenantsPage.tsx:61 + :82 — `loading` initialises `true`; for a non-super-admin `fetchTenants` returns before `setLoading(false)` → the list area (:278) never resolves.
59. FACT src/pages/app/TenantsPage.tsx:94-98 — 3 fabricated fallback tenants on read failure.
60. FACT src/pages/app/SuperAdminRolesPage.tsx:41-70 — static 4-role matrix whose `permissions` strings (`read:all_tenants`, `bypass:isolation`, …) exist in no other file.
61. FACT src/pages/app/TenantPermissionsPage.tsx:39-62 — static 8-permission catalog in 3 groups; only 5 ids match `src/lib/tenancy.ts:68-78` `PERMISSION_LIST`; `run_analysis`, `verify_osint`, `edit_settings` are invented, and `create_annotations`, `create_drawings`, `verify_data`, `manage_billing` are omitted.
62. FACT src/pages/app/TenantRoleEditPage.tsx:59-78 (+dataset CRUD to :78) — a **third** local catalog `AVAILABLE_PERMISSIONS` (24 entries) duplicating the 8 canonical ids verbatim and adding 16 colon-form ids; `calculatePermissionsMask` (src/lib/tenancy.ts:79-83) ignores any id absent from `PERMISSION_LIST`, so those 16 toggles produce no bitmask effect.
63. FACT src/pages/app/TenantUsersPage.tsx:136 — super-admin branch keys on `profile?.role === 'superadmin'`, a value the canonical set (`src/lib/firebase.ts:210`, `firestore.rules:89,113`) never assigns → dead branch.
64. FACT src/pages/app/TenantAddUserPage.tsx:73, TenantUserRolePage.tsx:97, TenantRoleEditPage.tsx:136 — submit-time guards require `profile?.role` ∈ {`owner`,`admin`} (or `owner` only); a real `tenant_admin` fails all three. `owner` is a tenant role-catalog id (src/lib/tenancy.ts:109,133,169,176), not a `profile.role` value.
65. FACT src/pages/app/ImpersonationLogsPage.tsx:70-73 — fallback audit rows contain a raw personal email address and fabricated tenant emails committed in source.
66. FACT src/pages/app/Map3DPage.tsx:124 — super admins in non-general browse mode are shown a "SuperAdmin 3D Map Barrier Mode" screen; src/pages/app/MapPage.tsx:3598 — the same barrier is duplicated for `/app/map`; both screens are ~45-55 lines of near-identical JSX.
67. FACT src/pages/app/MapPage.tsx:281-283 — comment states the four `src/pages/app/map/*Zone.tsx` files "exist as Phase 2 extraction scaffolding but are not yet mounted; imports removed"; repo-wide grep confirms no `import` of `MapCanvasZone|MapSearchZone|MapStatusZone|MapToolsZone` outside their own files (1,014 lines of unwired JSX).
68. FACT src/pages/app/ProfilePage.tsx:120-124 — avatar upload calls `ref(storage, 'avatars/{uid}/…')` + `uploadBytes` directly against `firebase/storage`, bypassing the provider-agnostic `useStorage` hook (used by ProjectDetailPage.tsx:97); the documented convention is `users/{uid}/{namespace}/` (src/hooks/useStorage.ts:13).
69. FACT src/pages/app/ProfilePage.tsx:157-170 — identity save writes three places: Firebase Auth `updateProfile`, `users/{uid}` (`updateDoc`), and `user_profiles` via `updateProfile()`.
70. FACT src/pages/app/HeritagePage.tsx:91 — `const parcels = searchCCTParcels(...)` with **no `await`**, then `parcels[0]`; `searchCCTParcels` is `async` (src/source_connectors/cctOpenDataClient.ts:543) **and** resolves a `{type:'FeatureCollection',features:[…]}` object (:551-556, :587) — so `.length`/`[0]` are undefined for both call sites. Correct consumption pattern is visible at src/hooks/useErfSearch.ts:288 and src/mcp/capewiseMcpServer.ts:184.
71. FACT src/pages/planning/RezoningWizard.tsx:106-107 — awaits the call but tests `parcels.length > 0` on a FeatureCollection object → the Erf lookup branch can never succeed; else-branch toast (:120-123) always fires.
72. FACT src/pages/planning/RezoningWizard.tsx:127-161 — `handleGenerateAiMotivation` builds a template literal inside `setTimeout(…, 600)`; no Gemini/API call anywhere in the file (grep: only `calculateStatutoryBulk` :36 and `searchCCTParcels` :37 imports).
73. FACT src/pages/planning/RezoningWizard.tsx:136 — the "AI" draft hardcodes the sentence "Rezoning from Single Residential 1 (SR1) to General Residential 2 (GR2)" independent of the user's actual `currentZoning`/`proposedZoning`.
74. FACT src/pages/planning/RezoningWizard.tsx:521-527 — the terminal "Complete & Export Summary" button only emits a toast claiming "Rezoning Dossier Saved — Application parameters stored in project"; no write exists in the file.
75. FACT src/pages/admin/WorkspacesPage.tsx:53,98 — `isSuperAdmin` (function) OR'd as a boolean makes `canAdminister` always true; the restricted screen at :180-195 is unreachable.
76. FACT src/pages/admin/WorkspacesPage.tsx:57-88,103-122 — three invented workspaces are the initial state and also the silent error fallback (`catch {}` :120-122); :307-311 always renders "Active" ignoring `ws.status`.
77. FACT src/pages/admin/WorkspacesPage.tsx:159-168 — a failed `updateDoc` is caught and re-toasted as "Seat Allocation Saved (Local)".
78. FACT src/pages/app/AnalyticsPage.tsx:785,822,995 + :1852-1945 — the "Python" tab is a client-side simulated terminal (`addLineWithDelay`, `setTimeout`), executing no code; :910-922 the BigQuery tab surfaces the server's `data.simulated` flag.
79. FACT src/pages/app/ProjectDetailPage.tsx:207-214 — a fixed `propertySampleProps` fixture (Erf 1029 / Cafda Village / R1,450,000 / 480 m²) is passed into project surfaces; :542-546 — the findings tab hardcodes `projectId || 'proj-default'` and `propertyId="wcgp-1029"`.
80. FACT src/pages/app/PlanningPage.tsx:154-155 — active parcel falls back to `CADASTRE_PARCELS_STORE[0]`; that store holds 6 fixture records (src/source_connectors/cctOpenDataClient.ts:208) → the "top-25" housing MCDA (:186-190) ranks at most 6 synthetic parcels.
81. FACT src/pages/app/PlanningPage.tsx:383-393 — 11 numbered studio tabs, while the file PURPOSE (:5-8) claims "all ten … capabilities".
82. FACT src/pages/app/PlanningPage.tsx:181-249 — the studio loader's dependency array is `[selectedGeography]` while the body reads `housingWeights`, `infraUnitsInput`, `activeParcel` and `location.state` → stale-closure reads.
83. FACT src/pages/app/TenantSettingsPage.tsx:118,208-214,222,232 — API keys live only in `useState`; tokens are minted with `Math.random().toString(16)` ×28 under a `cw_live_` prefix; "Permanently revoked" (:236-239) is a state filter. :125,:238-244 — the logo upload produces a `FileReader` base64 preview that is never persisted.
84. FACT src/pages/app/TenantSettingsPage.tsx:332-368 — 5 tabs (`general`, `security`, `privacy`, `api`, `customization`); the file header (:5-7) documents only 4 and omits `privacy`.
85. FACT src/pages/app/DealsPage.tsx:167,315,375,616-619 — demo fixtures are explicitly labelled and excluded from production totals (best-in-repo disclosure); src/hooks/useDeals.ts:161 still hardcodes a `tenantId` fallback `'tenant_companya'`.
86. FACT src/components/layout/OnboardingModal.tsx:88-110 — onboarding auto-opens for any signed-in user whose `localStorage` flag is absent and Firestore `hasCompletedOnboarding` is not `true`; completion writes both (:117, :121-127).
87. FACT src/pages/auth/OnboardPage.tsx:1276-1285 — the error-simulation console is gated on `currentUserIsSuperAdmin || window.__capewise_dev_mode`; the same `__capewise_dev_mode` global unlocks Map3DPage's HUD telemetry (:410). A console-settable global is not an authorization boundary.
88. FACT src/hooks/useProjects.ts:79,116,129 and useSavedMaps.ts:81,151 / useDrawings.ts:85,143 / useBookmarks.ts:76,146 / useAnnotations.ts:86,162 — read paths silently `return` for guests while write paths `throw new Error("Must be logged in.")`; `/app/map` (unauthenticated-reachable) exposes those write affordances.
89. FACT firestore.rules:239-243 — `tenants/{tenantId}` update requires `isTenantAdmin(tenantId) || isSuperAdmin()`, so the WorkspacesPage admin-console flaw is blocked server-side; rules :82-126 derive roles from custom claims only (`superadmin` bool or `role in ['tenant_admin','super_admin']`).
90. FACT firebase.json hosting.rewrites — `/api/** → /api` plus SPA fallback `** → /index.html`; no `/app/*`-specific rewrites, so deep links resolve client-side and unknown paths reach the `*` redirect.

---

## 4. Partially implemented / stubbed

| Item | Where | Status |
|---|---|---|
| `/app/appeals` | linked src/components/map/rail/LeftDiscoveryRail.tsx:334-346 ("MPRA Section 49 Valuation Appeals") | **No route.** Falls to catch-all `*` → public landing. The real appeal surface is the in-map drawer `ValuationAppealStudioDrawer` (MapPage.tsx:298, :6588). |
| `/app/tasks` | App.tsx:253, screen TasksPage.tsx | Route + full screen implemented; **zero** inbound links anywhere (grep excluding App.tsx = 0). |
| `/app/heritage`, `/app/rezoning-wizard`, `/app/planning/wizard`, `/app/workspaces`, `/app/admin-workspaces` | App.tsx:283-287 | Screens exist; only self-referential header comments mention the paths (verified by grep) → reachable by typing URL only. |
| `/app/compare` | App.tsx:272 | Not in sidebar (contradicting CollapsibleSidebar.tsx:44); reachable only via CompareTray button. |
| `/app/areas` | AreaIndexPage.tsx:71-101 | Intentional placeholder shell (self-labelled DEMO), no data layer. |
| `/app/areas/:areaId` | AreaDetailPage.tsx:145-263 | 5 of 7 tabs static copy; 1 live component; provenance card hardcoded "missing"; "Link to Project" button inert. |
| `/app/rezoning-wizard` step 6 | header :16 vs :180-205,:511 | Sixth step described but never built; export button is a toast (:524). |
| AI motivation drafting | RezoningWizard.tsx:127-161 | Template + `setTimeout`; not AI-backed. |
| Heritage screening | HeritagePage.tsx:91 (broken call), :100-108 | Decision logic is a 6-suburb substring heuristic + `extent > 5000`; no HPOZ geometry intersection; seeded fabricated Bo-Kaap result shown pre-search (:63-82). |
| Data source health | DataStatusDashboard.tsx:45-145,167-169 | Static manifest + inert "Run Validations"; one live endpoint with hardcoded tenant. |
| Super-admin KPIs | SuperAdminDashboard.tsx:63-68,136-139 | `setStats` never invoked → permanent fake numbers. |
| Tenant dashboard KPIs | TenantDashboard.tsx:117-121 (success path) | Only `memberCount` computed; `projectCount: 6`, `drawingsCount: 14`, `activeTasks: 19` hardcoded. |
| API keys management | TenantSettingsPage.tsx:118,199-215 | Local-state mock; `Math.random` token format; no server or Firestore backing. |
| Python analytics sandbox | AnalyticsPage.tsx:785,822,995,1852-1945 | Simulated terminal playback. |
| Breadcrumb system | src/components/ui/Breadcrumb.tsx | Built + exported, used by 0 pages. |
| Map "zone" decomposition | src/pages/app/map/*.tsx (4 files, 1,014 lines) | Extracted scaffolding, unwired (self-declared MapPage.tsx:281-283). |
| `sidebarContent` panel | WorkspacePanelLayout.tsx:253,:741 | Prop plumbed through, no consumer. |
| Per-item nav RBAC | CollapsibleSidebar.tsx:132,:342 | Field + expression exist, always true. |
| `'checking'` health state | ConnectionHealthContext.tsx:55; AppLayout.tsx:110,134-136 | Type member never assigned → dead UI branch. |
| `EnvWarningBanner` | main.tsx:153 | Implemented, never mounted. |
| Google Maps `APIProvider` at App level | App.tsx:11,:17,:32 header claims; :163 unused const | Actually mounted in CoreMapViewer.tsx:80. |
| Return-to-origin after login | RequireAuth.tsx:90 sets `state.from`; SignInPage.tsx:120 / SignUpPage.tsx:80 consume it | Works, but `SignOutButton.tsx:56` → `/signin` alias hop and catch-all `*` → `/` can drop the intended destination. |
| SuperAdmin global team view | TenantUsersPage.tsx:136 | Dead (`'superadmin'` never matches). |
| `/app/map` guest writes | MapPage (no `user` guard) + hooks `throw` | Guest-visible affordances with silent/throwing writes. |
| Deprecated palette | OmniSearchCommandPalette.tsx | Intentional no-op retained "for import-compat" though nothing imports it. |

---

## 5. Risks & weaknesses

Authorization surface (client-side)
1. **Admin screens without render-level gates.** `/app/admin-dashboard` (SuperAdminDashboard.tsx:75 gates only data), `/app/tenant-dashboard` (no gate), `/app/settings` (no gate), `/app/permissions`, `/app/admin-roles`, `/app/verification` (no gate, live Firestore query at :178) are reachable by any tenant member via URL — `TenantAuthGuard` only proves tenancy membership, not role (TenantAuthGuard.tsx:115-124). Firestore rules + server admin endpoints are the only real barrier; the UI still discloses admin affordances and layout.
2. **WorkspacesPage privilege gate is a no-op** (WorkspacesPage.tsx:53,98) — function-vs-boolean conflation of `useAuth().isSuperAdmin` (AuthContext.tsx:83). Any authenticated user sees the seat-allocation console and can press Save; the write then fails and is masked by "Saved (Local)" (:159-168). This is the exact failure mode AGENTS.md §6's "enforcement triangle" warns about (UI disagrees with rules).
3. **Role-vocabulary drift**: `super_admin`/`tenant_admin`/`standard_user` (firebase.ts:210, rules:89,113) vs `owner`/`admin`/`superadmin`/`viewer`/`analyst`/`editor` in the tenant pages (TenantUsersPage.tsx:136, TenantAddUserPage.tsx:73, TenantUserRolePage.tsx:97, TenantRoleEditPage.tsx:136, tenancy.ts:109-176). Consequences: legitimate tenant admins are blocked from invite/role-edit/remove-member; the super-admin global team view never runs.
4. **Four divergent permission catalogs** (tenancy.ts:68-78 canonical; TenantPermissionsPage.tsx:39-62; TenantRoleEditPage.tsx:59-78; SuperAdminRolesPage.tsx:41-70). Colon-form ids in the editor are silently dropped by `calculatePermissionsMask` (tenancy.ts:79-83), so the UI can grant permissions that do not exist.
5. **`capewise_force_bypass_errors`** (TenantAuthGuard.tsx:106-109) and **`window.__capewise_dev_mode`** (OnboardPage.tsx:1276, Map3DPage.tsx:410) are browser-controllable flags; the first is additionally permitted whenever `process.env.NODE_ENV !== 'production'` is undefined at build (:101-104), which widens the window in a mis-set build.
6. **Privileged-role impersonation copy** in committed fallback fixtures (ImpersonationLogsPage.tsx:70-73) exposes a personal email address and fabricated municipal addresses in a public repo.
7. Super-admins are denied the two flagship GIS surfaces (`MapPage.tsx:3598`, `Map3DPage.tsx:124`), pushing operators to impersonation (a privileged, audited action) just to view a map — an availability/usability risk and an audit-noise generator.

Navigation integrity
8. **Broken nav link to `/app/appeals`** (LeftDiscoveryRail.tsx:334) ejects the user from `/app` to the public landing via the `*` redirect (App.tsx:299) — no 404 screen, no return path.
9. `/app/projects/new` (ParcelDetailPage.tsx:376) resolves to `projects/:projectId` = "new" → "Project not found" (ProjectDetailPage.tsx:200-207), not a create form.
10. `SignOutButton` targets the `/signin` alias (extra hop) instead of the canonical `/sign-in`.
11. On desktop `/app/map` and `/app/map3d` there is no sidebar (AppLayout.tsx:158-164 + unwired `sidebarContent`), so tenant switcher, role navigation and sign-out are absent from the default landing screen; only 4 rail quick-jumps remain, one of them broken.
12. `isMapRoute` is a substring test (AppLayout.tsx:140) — any future path containing `/map` (e.g. `/app/mapping`) silently loses the sidebar.
13. Six routes are unlinked (`/app/tasks`, `/app/heritage`, `/app/rezoning-wizard`, `/app/planning/wizard`, `/app/workspaces`, `/app/admin-workspaces`) plus `/app/compare` outside the sidebar — discoverability, not correctness, but they are also untestable through the UI.
14. The sidebar duplicates 5 of its destinations in `LibraryPage.tsx:71-75` deep links and the map rail duplicates `/app/dashboard`, `/app/planning`, `/app/library` — three independent nav sources to keep in sync.
15. `hidden sm:hidden` brand span (AppLayout.tsx:269) is dead markup that still occupies the flex row.

Data-path / state weaknesses on screens
16. Silent error-swallowing in fallback-to-fixture paths: WorkspacesPage.tsx:120, TenantsPage.tsx:92-98, SuperAdminDashboard.tsx:85-92, ImpersonationLogsPage.tsx:69-73, useSourceCatalog.ts:301-303. Users cannot distinguish real data from seeded data on these five screens (DealsPage and the DEMO-banner pages are the disciplined counter-examples).
17. Two screens have no loading state at all (WorkspacesPage, AreaIndexPage/AreaDetailPage), and LibraryPage (src/pages/app/LibraryPage.tsx:95-99) discards every hook's `error` value.
18. Unbounded client-side list work: PlanningPage maps the whole fixture store per weight change (:258-262); BookmarksPage runs a per-card live-parcel upgrade effect (:55-69) — N network probes for N bookmarks.
19. `Parcels`/`Heritage`/`Wizard` misuse of `searchCCTParcels` (HeritagePage.tsx:91, RezoningWizard.tsx:107) means two publicised statutory features cannot succeed at their first step.
20. ProfilePage bypasses the storage abstraction (ProfilePage.tsx:120-124) and writes to `users/{uid}` plus `user_profiles` plus auth display name (:157-170) — three-write fan-out with no rollback and a path (`avatars/…`) outside the SAS-confined `users/{uid}/` convention.
21. TenantSettingsPage minting `cw_live_…` tokens with `Math.random` (:201-203) trains users to treat a non-secure random string as an API credential, even though it is never honoured server-side.
22. ProjectDetailPage's `projectId || 'proj-default'` and `propertyId="wcgp-1029"` (:544-545) mean evidence/findings may be written against a fixed synthetic project/property.
23. WatchlistsPage (src/pages/app/WatchlistsPage.tsx:57-69) has no try/catch around `createWatchlist` and uses raw `rose-*` palette classes instead of `state-*` tokens; RezoningWizard's erf lookup similarly lacks error handling (:104-125).
24. `PlanningPage` stale-closure effect (:181-249 vs dependency array :249) can show metrics for a previous geography/weight set.

Accessibility / structure observations
25. Shell a11y is generally strong (skip links AppLayout.tsx:147-152 / PublicLayout.tsx:56-61, `role="main"` + `id="main-content"` :357, 44px targets, `focus-visible:ring-focus-ring`). Two hand-rolled dialogs — WorkspacesPage seat modal (:331-375) and DashboardPage create-project modal (DashboardPage.tsx:98-154) — lack `role="dialog"`, focus trap and Escape handling.
26. Sidebar's "group header" is a `<button aria-expanded>` (:314-325) that toggles a height-animated region without an `aria-controls`/region pairing.
27. Tab strips on AreaDetailPage (:124-137), ParcelDetailPage (:? tabs at :146-154), PlanningPage (:383-393), ProjectDetailPage (:265-307) are plain buttons — no `role="tablist"`/`aria-selected`, though each tab body is `aria-label`ed at the container level.

---

## 6. Doc-vs-reality divergences

| Documented claim | Source | Reality |
|---|---|---|
| "App wraps map-dependent pages in the Google Maps APIProvider" + `DEPENDENCIES: @vis.gl/react-google-maps (APIProvider)` + `env: VITE_GOOGLE_MAPS_API_KEY` | App.tsx:17, :32, :34 | No `APIProvider` import in App.tsx; mount is `CoreMapViewer.tsx:80`; env actually read is `VITE_GOOGLE_MAPS_PLATFORM_KEY` (:163), and the const is unused. |
| "`/app/feature-verification` … both paths resolve" | App.tsx:47 | True, but the redirect lives inside the `TenantAuthGuard` group while the comment frames it purely as dedup — a signed-out visitor to `/app/feature-verification` is bounced to `/sign-in`, not `/app/verification`. |
| "TRACK R3: added Command Center (/app/dashboard) + Compare Selected (/app/compare) to Pipelines" | CollapsibleSidebar.tsx:44 | `/app/dashboard` present (:180); `/app/compare` absent from every nav group. |
| "Step 6: Departure Schedule Export & Review" | RezoningWizard.tsx:16, :11-16 | 5 steps implemented (:180-205, :511); no export, no review step, no persistence (:521-527). |
| "Unifies all ten production GIS … capabilities" | PlanningPage.tsx:5-8 | 11 numbered tabs (:383-393). |
| "AnalyticsPage component (default export at line 372)" | AnalyticsPage.tsx:20 | Named export at :419; no default export (App.tsx:116 remaps `m.AnalyticsPage`). |
| "tabs for general org details, security policies, API keys, and customization" | TenantSettingsPage.tsx:5-7 | 5 tabs incl. `privacy` (:350, :715). |
| "Render an EnvWarningBanner when the Google Maps API key is missing" | main.tsx:13, :21 | Component defined (:153), never rendered. |
| "Feeds off hardcoded market data" / "default export at line 372" | AnalyticsPage.tsx:16-20 | Seed-data statement is accurate; the export statement is not (row above). |
| "SearchAutocomplete onSelect currently only logs the selected hit" | AreaIndexPage.tsx:37-39 | No `SearchAutocomplete` is rendered at all; a static hint replaces it (:79). |
| `/app/map` "public-first … decoupled from TenantAuthGuard per Decision D-01" | App.tsx:56 | Accurate for reads; hooks throw on writes for guests (useSavedMaps.ts:151 etc.) with no sign-in prompt in the map UI. |
| Sidebar "Hide-not-delete: never delete routes/files for dedup" | CollapsibleSidebar.tsx:54 | Honoured — all dedup is `Navigate` + hide (App.tsx:279, :292-296). No contradiction found. |
| Handbook §7 "use `primary-*`, never raw hex" / `state-*` for status | AGENTS.md §7 | AppLayout shell still uses `emerald-*`, `rose-*`, `amber-*`, `sky-400`, `black/80` literals (AppLayout.tsx:116-136, :185-204, :224-231, :295-311); WatchlistsPage uses `rose-*` as its accent (WatchlistsPage.tsx:95,:103,:120). |
| `.ai-memory`/docs claim `MapPage` is decomposed into zones | MapPage.tsx:281-283 | Zones exist but are unmounted (self-documented as pending "Slice 2"). |

---

## 7. Open questions (not resolvable read-only)

1. Is `/app/appeals` meant to become a route, or should `LeftDiscoveryRail.tsx:334` open `ValuationAppealStudioDrawer` (MapPage.tsx:6588) via state instead? No ticket text in code.
2. Which role vocabulary is authoritative — `super_admin/tenant_admin/standard_user` (rules, firebase.ts) or `owner/admin/viewer/analyst` (tenancy catalog, tenant pages)? Resolving it decides whether 5 tenant screens' guards are correct or simply broken.
3. Is the SuperAdmin map/3D barrier an intentional safety invariant or an accident of browseMode? Both screens call it a "System Invariant Enforced" (MapPage.tsx:3609, Map3DPage.tsx:138) with no spec reference.
4. Should `WorkspacesPage` (`/app/workspaces`) supersede the older `TenantsPage` (`/app/admin-tenants`), or is one slated for retirement? They overlap heavily but read/write different Firestore shapes (`tenants` both, seat model only in WorkspacesPage).
5. Is there any intended server-side contract for the `cw_live_…` tenant API keys (TenantSettingsPage) or for the `run_analysis`/`verify_osint`/`edit_settings` permission ids? `server.ts` route scan shows no key endpoints.
6. Are `/app/areas` + `/app/areas/:areaId` expected to be fed by a real dataset (which source, which collection), or is the "Areas & Precincts" nav entry to be hidden until then?
7. Which permission catalog should the three pages converge on — `PERMISSION_LIST` (bitmask) as the single source, with the 16 colon ids deleted or added to `PermissionFlags`?
8. Does product want guests on `/app/map` to be offered sign-in when they attempt a write (currently silent/throwing), per Decision D-01's scope?
9. Should the mobile-only drawer remain the sole sidebar on desktop `/app/map`, or is wiring `sidebarContent` (WorkspacePanelLayout.tsx:253) the intended fix?
10. Is `useNotifications`'s direct `match_logs` listener (useNotifications.ts:57-62) the intended authority for the header badge, given watchlist match generation is not visible in the UI?
11. Is the `hide-not-delete` policy (AGENTS.md/CollapsibleSidebar.tsx:54) meant to keep the deprecated `OmniSearchCommandPalette.tsx` file that nothing imports, or can it be archived?
12. Are the fabricated KPI numbers (`SuperAdminDashboard.tsx:63-68`, `TenantDashboard.tsx:117-121`) deliberately accepted as placeholders, or is a metrics endpoint expected (AGENTS.md §K "metrics on new APIs/jobs/queries only")?
